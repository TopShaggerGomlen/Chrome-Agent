import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const extensionId = "a".repeat(32);
const extensionOrigin = `chrome-extension://${extensionId}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(error => error ? reject(error) : resolve(port));
    });
    probe.on("error", reject);
  });
}

async function startServer() {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "chrome-ai-agent-test-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["index.js"], {
    cwd: serverDir,
    env: {
      ...process.env,
      PORT: String(port),
      RUNTIME_SECRETS_PATH: path.join(tempDir, "runtime.json"),
      WORKFLOW_RUNS_DIR: path.join(tempDir, "workflow-runs")
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += String(chunk); });
  child.stderr.on("data", chunk => { output += String(chunk); });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${output}`)), 5000);
    const check = setInterval(() => {
      const match = output.match(/Pair the extension with this one-time backend code: ([A-Za-z0-9_-]+)/);
      if (!match) return;
      clearTimeout(timer);
      clearInterval(check);
      resolve(match[1]);
    }, 20);
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`Server exited early (${code}): ${output}`)));
  }).then(pairingCode => ({ pairingCode }));

  const pairingCode = output.match(/Pair the extension with this one-time backend code: ([A-Za-z0-9_-]+)/)?.[1];
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    pairingCode,
    workflowRunsDir: path.join(tempDir, "workflow-runs"),
    async close() {
      child.kill();
      await new Promise(resolve => child.once("exit", resolve));
      await rm(tempDir, { recursive: true, force: true });
    }
  };
}

async function startFakeOllama() {
  const port = await freePort();
  let output = { reply: "Observed.", done: false, phase: "patient_search", action: null, fields: [], warnings: [] };
  let delayMs = 0;
  let requestCount = 0;
  let aborted = false;
  const requests = [];
  const server = createHttpServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    requestCount += 1;
    res.once("close", () => {
      if (!res.writableEnded) aborted = true;
    });
    const bodyChunks = [];
    for await (const chunk of req) bodyChunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(bodyChunks).toString("utf8")));
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    if (res.destroyed) return;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      id: "fake-request-id",
      model: "fake-local-model",
      choices: [{ message: { content: JSON.stringify(output) } }],
      usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 }
    }));
  });
  await new Promise((resolve, reject) => server.listen(port, "127.0.0.1", resolve).once("error", reject));
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    setOutput(value) { output = value; },
    setDelay(value) { delayMs = Number(value) || 0; aborted = false; },
    requestCount() { return requestCount; },
    lastRequest() { return requests.at(-1); },
    wasAborted() { return aborted; },
    close() { return new Promise(resolve => server.close(resolve)); }
  };
}

test("local backend pairs one extension and rejects cross-origin or unpaired settings access", async () => {
  const server = await startServer();

  try {
    const beforePair = await fetch(`${server.baseUrl}/settings`, { headers: { Origin: extensionOrigin } });
    assert.equal(beforePair.status, 403);

    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    assert.equal(pairResponse.status, 200);
    const { backendToken } = await pairResponse.json();
    assert.ok(backendToken);

    const foreign = await fetch(`${server.baseUrl}/settings`, { headers: { Origin: "https://example.invalid" } });
    assert.equal(foreign.status, 403);

    const unpaired = await fetch(`${server.baseUrl}/settings`, { headers: { Origin: extensionOrigin } });
    assert.equal(unpaired.status, 401);

    const settings = await fetch(`${server.baseUrl}/settings`, {
      headers: { Origin: extensionOrigin, Authorization: `Bearer ${backendToken}` }
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.headers.get("access-control-allow-origin"), extensionOrigin);

    const profiles = await fetch(`${server.baseUrl}/workflow-profiles`, {
      headers: { Origin: extensionOrigin, Authorization: `Bearer ${backendToken}` }
    }).then(response => response.json());
    assert.equal(profiles.profiles[0].adapterId, "trakcare-chartbook");
    assert.equal(profiles.profiles[0].externalViewer.kind, "pacs");

    const workflow = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers: { Origin: extensionOrigin, Authorization: `Bearer ${backendToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: "urolithiasis-v3", provider: "gpt_oss_20b_ollama", queue: "12345,2026-01-10,first" })
    });
    assert.equal(workflow.status, 201);
    const run = await workflow.json();
    assert.equal(run.records[0].id, "first");

    const exported = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/export.csv`, {
      headers: { Origin: extensionOrigin, Authorization: `Bearer ${backendToken}` }
    });
    assert.equal(exported.status, 200);
    assert.match(await exported.text(), /record_id/);
  } finally {
    await server.close();
  }
});

test("OpenAI sign-in settings accept only the supported GPT-5.6 models", async () => {
  const server = await startServer();

  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = {
      Origin: extensionOrigin,
      Authorization: `Bearer ${backendToken}`,
      "Content-Type": "application/json"
    };

    for (const model of ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]) {
      const response = await fetch(`${server.baseUrl}/settings`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider: "openai_signin_codex", model })
      });
      assert.equal(response.status, 200);
    }

    const invalid = await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "openai_signin_codex", model: "gpt-5.5" })
    });
    assert.equal(invalid.status, 400);

    const settings = await fetch(`${server.baseUrl}/settings`, { headers }).then(response => response.json());
    assert.equal(settings.provider, "openai_signin_codex");
    assert.equal(settings.codexModel, "gpt-5.6-luna");

    const workflowResponse = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        profileId: "urolithiasis-v3",
        provider: "openai_signin_codex",
        model: "gpt-5.6-terra",
        queue: "12345,2026-01-10",
        saveCloudConsent: true
      })
    });
    assert.equal(workflowResponse.status, 201);
    const workflow = await workflowResponse.json();
    assert.equal(workflow.metadata.provider, "openai_signin_codex");
    assert.equal(workflow.metadata.model, "gpt-5.6-terra");
  } finally {
    await server.close();
  }
});

test("recognized Patient Episode Search bypasses the provider and returns a verified deterministic action", async () => {
  const server = await startServer();
  const fakeOllama = await startFakeOllama();
  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = {
      Origin: extensionOrigin,
      Authorization: `Bearer ${backendToken}`,
      "Content-Type": "application/json"
    };
    await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "gpt_oss_20b_ollama",
        baseUrl: fakeOllama.baseUrl,
        model: "fake-local-model"
      })
    });
    const run = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        profileId: "urolithiasis-v3",
        provider: "gpt_oss_20b_ollama",
        queue: "SYN-1001,2026-01-10,deterministic-search"
      })
    }).then(response => response.json());
    assert.equal(run.metadata.workflowEngine, "contract-v8");
    assert.equal(run.records[0].goalState.version, 8);
    assert.equal(run.records[0].goalState.currentGoalId, "patient_search.enter_urn");

    const patientSearchContext = value => ({
      fullPage: {
        title: "Patient Episode Search: synthetic",
        url: "https://fixture.invalid/search",
        elements: [
          {
            frameId: 0,
            selector: "#PAPerson_Find_0-item-RegistrationNo",
            shadowPath: [],
            tag: "input",
            role: "textbox",
            type: "text",
            text: "URN",
            label: "URN",
            name: "RegistrationNo"
          },
          {
            frameId: 0,
            selector: "#PAPerson_Find_0-button-find1",
            shadowPath: [],
            tag: "button",
            role: "button",
            type: "",
            text: "Find",
            ariaLabel: "Find"
          }
        ],
        formValues: [{
          frameId: 0,
          selector: "#PAPerson_Find_0-item-RegistrationNo",
          shadowPath: [],
          label: "URN",
          name: "RegistrationNo",
          value
        }],
        chunks: []
      }
    });
    const planWithUrn = (value, visualContext) => fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/records/deterministic-search/plan`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          context: patientSearchContext(value),
          ...(visualContext ? { visualContext } : {})
        })
      }
    );
    const response = await planWithUrn("");

    assert.equal(response.status, 200);
    const step = await response.json();
    assert.equal(step.planningMode, "deterministic");
    assert.equal(step.goal, "patient_search.enter_urn");
    assert.equal(step.action.type, "type");
    assert.equal(step.action.text, "{{URN}}");
    assert.equal(step.action.typingPurpose, "urn");
    assert.deepEqual(step.postcondition, {
      kind: "field_value_equals_queued_urn",
      frameId: 0,
      selector: "#PAPerson_Find_0-item-RegistrationNo",
      shadowPath: []
    });
    assert.equal(step.completesGoal, true);
    assert.equal(fakeOllama.requestCount(), 0);
    assert.equal(JSON.stringify({
      action: step.action,
      postcondition: step.postcondition,
      reasonCode: step.reasonCode
    }).includes("SYN-1001"), false);

    const outcomeResponse = await fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/records/deterministic-search/goals/patient_search.enter_urn/outcome`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          status: "verified",
          method: "dom",
          pageStateId: "patient_episode_search",
          postcondition: "field_value_equals_queued_urn"
        })
      }
    );
    assert.equal(outcomeResponse.status, 200);
    const outcome = await outcomeResponse.json();
    assert.equal(outcome.run.records[0].goalState.currentGoalId, "patient_search.find");

    const matchingResponse = await planWithUrn("SYN-1001");
    assert.equal(matchingResponse.status, 200);
    const matchingStep = await matchingResponse.json();
    assert.equal(matchingStep.goal, "patient_search.find");
    assert.equal(matchingStep.action.type, "click");
    assert.equal(matchingStep.postcondition.contractId, "patient_list");
    assert.equal(fakeOllama.requestCount(), 0);

    const prefilledRun = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        profileId: "urolithiasis-v3",
        provider: "gpt_oss_20b_ollama",
        queue: "SYN-1001,2026-01-10,prefilled-search"
      })
    }).then(response => response.json());
    const prefilledResponse = await fetch(
      `${server.baseUrl}/workflow-runs/${prefilledRun.id}/records/prefilled-search/plan`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ context: patientSearchContext("SYN-1001") })
      }
    );
    assert.equal(prefilledResponse.status, 200);
    const prefilledStep = await prefilledResponse.json();
    assert.equal(prefilledStep.goal, "patient_search.find");
    assert.equal(prefilledStep.run.records[0].goalState.currentGoalId, "patient_search.find");
    assert.equal(prefilledStep.run.records[0].goalState.goals[0].completion.method, "observation");

    const mismatchResponse = await planWithUrn("SYN-9999");
    assert.equal(mismatchResponse.status, 200);
    const mismatchStep = await mismatchResponse.json();
    assert.equal(mismatchStep.action, null);
    assert.equal(mismatchStep.reasonCode, "trakcare_urn_mismatch");
    assert.equal(mismatchStep.allowVisualFallback, false);
    assert.equal(fakeOllama.requestCount(), 0);
    assert.equal(JSON.stringify({
      action: mismatchStep.action,
      postcondition: mismatchStep.postcondition,
      reasonCode: mismatchStep.reasonCode
    }).includes("SYN-9999"), false);

    const visualMismatchResponse = await planWithUrn("SYN-9999", { invalid: true });
    assert.equal(visualMismatchResponse.status, 200);
    const visualMismatchStep = await visualMismatchResponse.json();
    assert.equal(visualMismatchStep.action, null);
    assert.equal(visualMismatchStep.reasonCode, "trakcare_urn_mismatch");
    assert.equal(visualMismatchStep.allowVisualFallback, false);
    assert.equal(fakeOllama.requestCount(), 0);

    for (const [goalId, pageStateId, postcondition] of [
      ["patient_search.find", "patient_list", "page_matches_contract"],
      ["patient_search.open_patient", "episode_list", "page_matches_contract"]
    ]) {
      const goalResponse = await fetch(
        `${server.baseUrl}/workflow-runs/${run.id}/records/deterministic-search/goals/${goalId}/outcome`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            status: "verified",
            method: "dom",
            pageStateId,
            postcondition
          })
        }
      );
      assert.equal(goalResponse.status, 200);
    }

    const episodeElements = includeEpr => [
      {
        frameId: 4,
        selector: "#later-row-menu",
        shadowPath: [],
        tag: "button",
        role: "button",
        type: "button",
        ariaLabel: "Episode List Action Menu Row 3"
      },
      {
        frameId: 4,
        selector: "#top-row-menu",
        shadowPath: [],
        tag: "button",
        role: "button",
        type: "button",
        ariaLabel: "Episode List Action Menu Row 2"
      },
      ...(includeEpr ? [{
        frameId: 4,
        selector: "#top-epr",
        shadowPath: [],
        tag: "a",
        role: "menuitem",
        type: "",
        ariaLabel: "EPR Link. Menu item in Main Menu."
      }] : [])
    ];
    const planEpisode = includeEpr => fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/records/deterministic-search/plan`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          context: {
            fullPage: {
              title: "Episode List: synthetic",
              url: "https://fixture.invalid/episode-list",
              elements: episodeElements(includeEpr),
              formValues: [],
              chunks: []
            }
          }
        })
      }
    );

    const menuResponse = await planEpisode(false);
    assert.equal(menuResponse.status, 200);
    const menuStep = await menuResponse.json();
    assert.equal(menuStep.planningMode, "deterministic");
    assert.equal(menuStep.goal, "chartbook.open_top_episode_menu");
    assert.equal(menuStep.action.selector, "#top-row-menu");
    assert.deepEqual(menuStep.postcondition, {
      kind: "trakcare_epr_menu_observed",
      frameId: 4
    });
    assert.equal(menuStep.completesGoal, true);
    assert.equal(menuStep.allowVisualFallback, false);
    assert.equal(fakeOllama.requestCount(), 0);

    const menuOutcome = await fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/records/deterministic-search/goals/chartbook.open_top_episode_menu/outcome`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          status: "verified",
          method: "dom",
          pageStateId: "episode_list",
          postcondition: "trakcare_epr_menu_observed"
        })
      }
    );
    assert.equal(menuOutcome.status, 200);

    const eprResponse = await planEpisode(true);
    assert.equal(eprResponse.status, 200);
    const eprStep = await eprResponse.json();
    assert.equal(eprStep.goal, "chartbook.open_epr");
    assert.equal(eprStep.action.selector, "#top-epr");
    assert.equal(eprStep.postcondition.contractId, "active_problems");
    assert.equal(eprStep.completesGoal, true);
    assert.equal(eprStep.allowVisualFallback, false);
    assert.equal(eprStep.run.records[0].goalState.currentGoalId, "chartbook.open_epr");
    assert.equal(fakeOllama.requestCount(), 0);
  } finally {
    await fakeOllama.close();
    await server.close();
  }
});

test("planning a contract-v3 run marks it restart-required without migration", async () => {
  const server = await startServer();
  const fakeOllama = await startFakeOllama();
  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = {
      Origin: extensionOrigin,
      Authorization: `Bearer ${backendToken}`,
      "Content-Type": "application/json"
    };
    await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "gpt_oss_20b_ollama",
        baseUrl: fakeOllama.baseUrl,
        model: "fake-local-model"
      })
    });
    const run = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        profileId: "urolithiasis-v3",
        provider: "gpt_oss_20b_ollama",
        queue: "SYN-1001,2026-01-10,legacy-contract"
      })
    }).then(response => response.json());

    const runPath = path.join(server.workflowRunsDir, `${run.id}.json`);
    const persisted = JSON.parse(await readFile(runPath, "utf8"));
    persisted.records[0].goalState.version = 3;
    persisted.records[0].goalState.currentGoalId = "chartbook.open_episode";
    persisted.records[0].goalState.goals = [{
      id: "chartbook.open_episode",
      phase: "chartbook",
      status: "active"
    }];
    await writeFile(runPath, `${JSON.stringify(persisted, null, 2)}\n`);

    const response = await fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/records/legacy-contract/plan`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          context: {
            fullPage: {
              title: "Episode List",
              url: "https://fixture.invalid/episode-list",
              elements: [],
              formValues: [],
              chunks: []
            }
          }
        })
      }
    );
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.code, "WORKFLOW_RESTART_REQUIRED");
    assert.equal(body.run.status, "restart_required");
    assert.equal(body.run.records[0].goalState.version, 3);
    assert.equal(fakeOllama.requestCount(), 0);

    const reloaded = await fetch(`${server.baseUrl}/workflow-runs/${run.id}`, {
      headers
    }).then(result => result.json());
    assert.equal(reloaded.status, "restart_required");
    assert.equal(reloaded.records[0].goalState.currentGoalId, "chartbook.open_episode");

    const continueResponse = await fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/continue`,
      { method: "POST", headers, body: "{}" }
    );
    assert.equal(continueResponse.status, 409);
    const continueBody = await continueResponse.json();
    assert.equal(continueBody.code, "WORKFLOW_RESTART_REQUIRED");
    assert.equal(continueBody.run.status, "restart_required");
  } finally {
    await fakeOllama.close();
    await server.close();
  }
});

test("provider premature completion is advisory until the terminal contract goal", async () => {
  const server = await startServer();
  const fakeOllama = await startFakeOllama();
  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = { Origin: extensionOrigin, Authorization: `Bearer ${backendToken}`, "Content-Type": "application/json" };
    await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "gpt_oss_20b_ollama", baseUrl: fakeOllama.baseUrl, model: "fake-local-model" })
    });
    const run = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ profileId: "urolithiasis-v3", provider: "gpt_oss_20b_ollama", queue: "SYN-1001,2026-01-10,premature-done" })
    }).then(response => response.json());
    const initialGoalId = run.records[0].goalState.currentGoalId;
    fakeOllama.setOutput({ done: true, phase: "comorbidities", action: null, fields: [] });

    const response = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/records/premature-done/plan`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context: { fullPage: { title: "Record", url: "https://fixture.invalid/record", elements: [], formValues: [], chunks: [] } }
      })
    });
    assert.equal(response.status, 200);
    const step = await response.json();
    assert.equal(step.done, false);
    assert.equal(step.run.status, "active");
    assert.equal(step.run.records[0].goalState.currentGoalId, initialGoalId);
    assert.ok(step.warnings.some(warning => /provider completion was ignored/i.test(warning)));
    assert.doesNotMatch(step.warnings.join(" "), /SYN-1001|premature-done/i);

    const persisted = JSON.parse(await readFile(path.join(server.workflowRunsDir, `${run.id}.json`), "utf8"));
    assert.equal(persisted.status, "active");
    assert.equal(persisted.records[0].goalState.currentGoalId, initialGoalId);
  } finally {
    await fakeOllama.close();
    await server.close();
  }
});

test("Active Problems extracts before deterministic pagination and completes only after traversal exhaustion", async () => {
  const server = await startServer();
  const fakeOllama = await startFakeOllama();
  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = {
      Origin: extensionOrigin,
      Authorization: `Bearer ${backendToken}`,
      "Content-Type": "application/json"
    };
    await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "gpt_oss_20b_ollama", baseUrl: fakeOllama.baseUrl, model: "fake-local-model" })
    });
    const run = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ profileId: "urolithiasis-v3", provider: "gpt_oss_20b_ollama", queue: "SYN-2001,2026-01-10,active-problems" })
    }).then(response => response.json());
    const runPath = path.join(server.workflowRunsDir, `${run.id}.json`);
    const persisted = JSON.parse(await readFile(runPath, "utf8"));
    const record = persisted.records[0];
    for (const goal of record.goalState.goals) {
      if (goal.id === "comorbidities.active_problems") break;
      goal.status = "complete";
    }
    const activeGoal = record.goalState.goals.find(goal => goal.id === "comorbidities.active_problems");
    activeGoal.status = "active";
    record.goalState.currentGoalId = activeGoal.id;
    record.phase = "comorbidities";
    await writeFile(runPath, `${JSON.stringify(persisted, null, 2)}\n`);

    const page = ({ terminal, duplicate = false }) => ({
      fullPage: {
        title: "Active Problems",
        url: "https://fixture.invalid/active-problems",
        chunks: [{ chunkId: terminal ? "final" : "first", text: terminal ? "final page" : "first page" }],
        formValues: [],
        elements: [
          {
            frameId: 0,
            selector: "#clinical-assessment",
            shadowPath: [],
            tag: "button",
            role: "button",
            text: "Clinical Assessment"
          },
          ...(!terminal ? [{
            frameId: 0,
            selector: "#generated-active-problems-next",
            shadowPath: [],
            tag: "button",
            role: "button",
            ariaLabel: "active problems next page"
          }, ...(duplicate ? [{
            frameId: 0,
            selector: "#generated-active-problems-next-duplicate",
            shadowPath: [],
            tag: "button",
            role: "button",
            ariaLabel: "active problems next page"
          }] : [])] : [])
        ]
      }
    });
    const providerAction = {
      type: "click",
      selector: "#clinical-assessment",
      text: "",
      frameId: 0,
      shadowPath: []
    };
    const found = {
      fieldId: "K",
      status: "found",
      value: "1",
      source: "Observed source",
      sourceDate: "",
      url: "",
      snippet: "Observed evidence",
      note: ""
    };
    const unresolved = ["M", "N", "V", "W"].map(fieldId => ({
      fieldId,
      status: "unresolved",
      value: "",
      source: "",
      sourceDate: "",
      url: "",
      snippet: "",
      note: "Not observed"
    }));
    const planUrl = `${server.baseUrl}/workflow-runs/${run.id}/records/active-problems/plan`;
    const plan = context => fetch(planUrl, { method: "POST", headers, body: JSON.stringify({ context }) })
      .then(response => response.json());

    const visualAttempt = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context: page({ terminal: false }),
        visualContext: {
          captureId: "visual-12345678",
          coordinateSpace: "document-css-px",
          contentWidth: 100,
          contentHeight: 100,
          tiles: [{
            index: 0,
            row: 0,
            column: 0,
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            mediaType: "image/png",
            dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
          }]
        }
      })
    });
    assert.equal(visualAttempt.status, 409);
    assert.equal((await visualAttempt.json()).code, "ACTIVE_PROBLEMS_DOM_CONTEXT_REQUIRED");
    assert.equal(fakeOllama.requestCount(), 0);

    const ambiguous = await plan(page({ terminal: false, duplicate: true }));
    assert.equal(ambiguous.action, null);
    assert.equal(ambiguous.planningMode, "deterministic");
    assert.equal(ambiguous.reasonCode, "trakcare_active_problems_paginator_unscoped");
    assert.equal(fakeOllama.requestCount(), 0);

    fakeOllama.setOutput({ reply: "Observed.", done: true, phase: "comorbidities", action: providerAction, fields: [found, ...unresolved], warnings: [] });
    const first = await plan(page({ terminal: false }));
    assert.equal(first.action, null);
    assert.equal(first.done, false);
    assert.deepEqual(first.fieldsUpdated, ["K"]);
    assert.equal(first.run.records[0].fields.K.status, "found");
    assert.equal("M" in first.run.records[0].fields, false);
    assert.equal(first.run.records[0].goalState.currentGoalId, "comorbidities.active_problems");
    assert.ok(first.warnings.some(warning => /action.*discarded/i.test(warning)));
    assert.ok(first.warnings.some(warning => /unresolved/i.test(warning)));

    const next = await plan(page({ terminal: false }));
    assert.equal(next.action.type, "click");
    assert.equal(next.action.selector, "#generated-active-problems-next");
    assert.equal(next.planningMode, "deterministic");
    assert.equal(next.completesGoal, false);
    assert.doesNotMatch(next.reply, /Patient Search/i);
    assert.equal(fakeOllama.requestCount(), 1);

    const paginationOutcome = await fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/records/active-problems/goals/comorbidities.active_problems/outcome`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          status: "verified",
          method: "dom",
          pageStateId: "active_problems",
          postcondition: "active_problems_page_advanced"
        })
      }
    );
    assert.equal(paginationOutcome.status, 200);
    const observedPagination = await paginationOutcome.json();
    assert.equal(observedPagination.run.records[0].goalState.currentGoalId, "comorbidities.active_problems");

    fakeOllama.setOutput({ reply: "Observed.", done: true, phase: "comorbidities", action: providerAction, fields: unresolved, warnings: [] });
    const finalObserved = await plan(page({ terminal: true }));
    assert.equal(finalObserved.action, null);
    assert.deepEqual(finalObserved.fieldsUpdated, []);
    assert.equal("M" in finalObserved.run.records[0].fields, false);

    const final = await plan(page({ terminal: true }));
    assert.equal(final.action, null);
    assert.equal(final.done, false);
    assert.deepEqual(final.fieldsUpdated, ["M", "N", "V", "W"]);
    assert.equal(final.run.records[0].goalState.currentGoalId, "comorbidities.anaesthesia_comments");
    assert.equal(fakeOllama.requestCount(), 3);

    const patientSummary = elements => ({
      fullPage: {
        title: "Active Problems",
        text: "Patient Summary",
        url: "https://fixture.invalid/patient-summary",
        chunks: [],
        formValues: [],
        elements
      }
    });
    const patientSummaryControl = (ariaLabel, selector) => ({
      frameId: 4,
      selector,
      shadowPath: [],
      tag: "a",
      role: "treeitem",
      type: "",
      ariaLabel,
      visible: true,
      enabled: true,
      disabled: false
    });
    const operationsControl = patientSummaryControl(
      "Operations Has Data. Press Enter to Expand Sub Menus",
      "#generated-operations"
    );
    const clinicalAssessmentControl = patientSummaryControl(
      "Clinical Assessment Has Data. Press Enter to Expand Sub Menus",
      "#generated-clinical-assessment"
    );
    const operativeFormsControl = patientSummaryControl(
      "Operative Forms Has Data Loading",
      "#generated-operative-forms"
    );
    const outcomeUrl =
      `${server.baseUrl}/workflow-runs/${run.id}/records/active-problems/goals/comorbidities.anaesthesia_comments/outcome`;

    const operationsStep = await plan(patientSummary([
      clinicalAssessmentControl,
      operationsControl
    ]));
    assert.equal(operationsStep.reasonCode, "trakcare_operations_menu_observed");
    assert.equal(operationsStep.action.selector, "#generated-operations");
    assert.equal(operationsStep.completesGoal, false);
    assert.equal(operationsStep.allowVisualFallback, false);

    const operationsOutcomeResponse = await fetch(outcomeUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        status: "verified",
        method: "dom",
        pageStateId: "active_problems",
        postcondition: "trakcare_operative_forms_control_observed",
        frameId: 4
      })
    });
    assert.equal(operationsOutcomeResponse.status, 200);
    const operationsOutcome = await operationsOutcomeResponse.json();
    assert.equal(
      operationsOutcome.run.records[0].goalState.currentGoalId,
      "comorbidities.anaesthesia_comments"
    );

    const operativeFormsStep = await plan(patientSummary([
      clinicalAssessmentControl,
      operativeFormsControl
    ]));
    assert.equal(operativeFormsStep.reasonCode, "trakcare_operative_forms_observed");
    assert.equal(operativeFormsStep.action.selector, "#generated-operative-forms");
    assert.equal(operativeFormsStep.postcondition.contractId, "operative_forms");
    assert.equal(operativeFormsStep.completesGoal, false);
    assert.equal(operativeFormsStep.allowVisualFallback, false);

    const operativeFormsOutcomeResponse = await fetch(outcomeUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        status: "verified",
        method: "dom",
        pageStateId: "operative_forms",
        postcondition: "page_matches_contract"
      })
    });
    assert.equal(operativeFormsOutcomeResponse.status, 200);
    const operativeFormsOutcome = await operativeFormsOutcomeResponse.json();
    const preservedAnaesthesiaGoal = operativeFormsOutcome.run.records[0].goalState.goals
      .find(goal => goal.id === "comorbidities.anaesthesia_comments");
    assert.equal(
      operativeFormsOutcome.run.records[0].goalState.currentGoalId,
      "comorbidities.anaesthesia_comments"
    );
    assert.equal(preservedAnaesthesiaGoal.lastOutcome.status, "verified");

    const anaesthesiaFields = ["K", "M", "N", "Y"].map(fieldId => ({
      ...found,
      fieldId,
      value: fieldId === "K" ? "1" : fieldId === "Y" ? "3" : "0"
    }));
    fakeOllama.setOutput({
      reply: "Anaesthesia comments observed.",
      done: false,
      phase: "comorbidities",
      action: null,
      fields: anaesthesiaFields,
      warnings: []
    });
    const evidenceStep = await plan({
      fullPage: {
        title: "Operative Forms",
        url: "https://fixture.invalid/operative-forms",
        chunks: [{ chunkId: "anaesthesia", text: "Anaesthesia Clearance comments" }],
        elements: [],
        formValues: []
      }
    });
    assert.deepEqual(evidenceStep.fieldsUpdated, ["K", "M", "N", "Y"]);
    assert.equal(evidenceStep.run.records[0].goalState.currentGoalId, "laboratory.a1c");
  } finally {
    await fakeOllama.close();
    await server.close();
  }
});

test("field-goal page mismatches pause before provider planning and preserve deterministic recovery precedence", async () => {
  const server = await startServer();
  const fakeOllama = await startFakeOllama();
  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = {
      Origin: extensionOrigin,
      Authorization: `Bearer ${backendToken}`,
      "Content-Type": "application/json"
    };
    await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "gpt_oss_20b_ollama", baseUrl: fakeOllama.baseUrl, model: "fake-local-model" })
    });
    const run = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ profileId: "urolithiasis-v3", provider: "gpt_oss_20b_ollama", queue: "SYN-3001,2026-01-10,goal-mismatch" })
    }).then(response => response.json());
    const runPath = path.join(server.workflowRunsDir, `${run.id}.json`);
    const persisted = JSON.parse(await readFile(runPath, "utf8"));
    const record = persisted.records[0];
    for (const goal of record.goalState.goals) {
      if (goal.id === "comorbidities.anaesthesia_comments") break;
      goal.status = "complete";
    }
    const activeGoal = record.goalState.goals.find(goal => goal.id === "comorbidities.anaesthesia_comments");
    activeGoal.status = "active";
    record.goalState.currentGoalId = activeGoal.id;
    record.phase = "comorbidities";
    await writeFile(runPath, `${JSON.stringify(persisted, null, 2)}\n`);

    const planUrl = `${server.baseUrl}/workflow-runs/${run.id}/records/goal-mismatch/plan`;
    const mismatchResponse = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context: {
          fullPage: {
            title: "Laboratory Results",
            url: "https://fixture.invalid/patient/SYN-3001/laboratory",
            elements: [],
            formValues: [],
            chunks: []
          }
        },
        visualContext: { invalid: true }
      })
    });
    assert.equal(mismatchResponse.status, 200);
    const mismatch = await mismatchResponse.json();
    assert.equal(mismatch.action, null);
    assert.deepEqual(mismatch.fieldsUpdated, []);
    assert.deepEqual(mismatch.blockedActions, []);
    assert.equal(mismatch.planningMode, "deterministic");
    assert.equal(mismatch.reasonCode, "workflow_goal_page_mismatch");
    assert.equal(mismatch.goal, "comorbidities.anaesthesia_comments");
    assert.equal(mismatch.allowVisualFallback, false);
    assert.equal(mismatch.visualFallbackUsed, false);
    assert.ok(mismatch.warnings.some(warning => /current page does not match the active goal/i.test(warning)));
    assert.equal(fakeOllama.requestCount(), 0);

    const mismatchAudit = mismatch.run.records[0].audit.at(-1);
    assert.equal(mismatchAudit.type, "workflow_goal_page_mismatch");
    assert.equal(mismatchAudit.goalId, "comorbidities.anaesthesia_comments");
    assert.deepEqual(mismatchAudit.expectedPageStates, ["operative_forms", "anaesthesia_clearance"]);
    assert.equal(mismatchAudit.observedPageState, "laboratory_results");
    assert.equal(mismatchAudit.contextMode, "full");
    assert.equal(mismatchAudit.cacheHit, false);

    const diagnostics = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/diagnostics`, { headers })
      .then(response => response.json());
    assert.equal(diagnostics.latest.reasonCode, "workflow_goal_page_mismatch");
    assert.equal(diagnostics.latest.goalId, "comorbidities.anaesthesia_comments");
    assert.deepEqual(diagnostics.latest.expectedPageStates, ["operative_forms", "anaesthesia_clearance"]);
    assert.equal(diagnostics.latest.observedPageState, "laboratory_results");
    assert.equal(diagnostics.latest.contextMode, "full");
    assert.equal(diagnostics.latest.cacheHit, false);
    assert.doesNotMatch(JSON.stringify(diagnostics), /SYN-3001|fixture\.invalid/i);

    const blockedRecoveryResponse = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context: {
          fullPage: {
            title: "Active Problems",
            text: "Patient Summary",
            url: "https://fixture.invalid/patient/SYN-3001/active-problems",
            elements: [],
            formValues: [],
            chunks: []
          }
        }
      })
    });
    assert.equal(blockedRecoveryResponse.status, 200);
    const blockedRecovery = await blockedRecoveryResponse.json();
    assert.equal(blockedRecovery.action, null);
    assert.equal(blockedRecovery.reasonCode, "trakcare_operations_menu_not_observed");
    assert.equal(blockedRecovery.planningMode, "deterministic");
    assert.equal(fakeOllama.requestCount(), 0);

    const recoveryResponse = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context: {
          fullPage: {
            title: "Active Problems",
            text: "Patient Summary",
            url: "https://fixture.invalid/patient/SYN-3001/active-problems",
            elements: [{
              frameId: 2,
              selector: "#operations",
              shadowPath: [],
              tag: "button",
              role: "button",
              ariaLabel: "Operations has data. Press Enter to expand sub menus"
            }],
            formValues: [],
            chunks: []
          }
        }
      })
    });
    assert.equal(recoveryResponse.status, 200);
    const recovery = await recoveryResponse.json();
    assert.equal(recovery.reasonCode, "trakcare_operations_menu_observed");
    assert.equal(recovery.action.selector, "#operations");
    assert.equal(recovery.allowVisualFallback, false);
    assert.equal(fakeOllama.requestCount(), 0);
  } finally {
    await fakeOllama.close();
    await server.close();
  }
});

test("workflow routes use the provider driver contract, strict action protocol, budgets, and diagnostics", async () => {
  const server = await startServer();
  const fakeOllama = await startFakeOllama();
  try {
    const pairResponse = await fetch(`${server.baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: extensionOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionId, pairingCode: server.pairingCode })
    });
    const { backendToken } = await pairResponse.json();
    const headers = { Origin: extensionOrigin, Authorization: `Bearer ${backendToken}`, "Content-Type": "application/json" };
    const savedSettings = await fetch(`${server.baseUrl}/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "gpt_oss_20b_ollama", baseUrl: fakeOllama.baseUrl, model: "fake-local-model" })
    });
    assert.equal(savedSettings.status, 200);

    const statusResponse = await fetch(`${server.baseUrl}/providers/status`, { headers });
    assert.equal(statusResponse.status, 200);
    const providerStatus = await statusResponse.json();
    assert.equal(providerStatus.providers.length, 5);
    assert.ok(providerStatus.providers.every(provider => provider.capabilities.structuredGeneration));
    assert.equal(providerStatus.providers.find(provider => provider.id === "openai_signin_codex")?.capabilities.images, true);
    assert.equal(providerStatus.providers.find(provider => provider.id === "gpt_oss_20b_ollama")?.capabilities.images, false);
    assert.doesNotMatch(JSON.stringify(providerStatus), /backendToken|apiKey/i);

    const createResponse = await fetch(`${server.baseUrl}/workflow-runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ profileId: "urolithiasis-v3", provider: "gpt_oss_20b_ollama", queue: "12345,2026-01-10,route-record" })
    });
    const run = await createResponse.json();
    const planUrl = `${server.baseUrl}/workflow-runs/${run.id}/records/route-record/plan`;
    const context = { fullPage: { url: "http://fixture.test/record", title: "Record", chunks: [
      { chunkId: "one", text: "Initial evidence for queued URN 12345." },
      { chunkId: "stable", text: "UNCHANGED_REGION_SENTINEL" }
    ], elements: [], formValues: [{
      selector: "#urn",
      frameId: 0,
      label: "URN",
      name: "RegistrationNo",
      value: "12345"
    }], scroll: { scrollTop: 0, viewportHeight: 800, documentHeight: 800, atBottom: true },
    scrollableRegions: [{
      selector: "#clinical-results",
      frameId: 3,
      shadowPath: [],
      vertical: true,
      scrollTop: 0,
      clientHeight: 600,
      scrollHeight: 2200,
      atBottom: false
    }] } };
    const planResponse = await fetch(planUrl, { method: "POST", headers, body: JSON.stringify({ provider: "gpt_oss_20b_ollama", context }) });
    assert.equal(planResponse.status, 200);
    const plan = await planResponse.json();
    assert.equal(plan.action.type, "scroll");
    assert.equal(plan.action.selector, "#clinical-results");
    assert.equal(plan.completesGoal, false);
    assert.equal(plan.postcondition.kind, "scroll_position_changed");
    assert.equal("actions" in plan, false);
    assert.equal(plan.goal, "patient_search.enter_urn");
    assert.match(JSON.stringify(fakeOllama.lastRequest()), /patient_search\.enter_urn/);
    assert.doesNotMatch(JSON.stringify(fakeOllama.lastRequest()), /12345/);

    const diagnosticsResponse = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/diagnostics`, { headers });
    const diagnostics = await diagnosticsResponse.json();
    assert.equal(diagnostics.inputTokens, 11);
    assert.equal(diagnostics.outputTokens, 3);
    assert.ok(diagnostics.cacheHits >= 0);
    assert.match(diagnostics.runId, /^sha256:/);
    const diagnosticsExportResponse = await fetch(
      `${server.baseUrl}/workflow-runs/${run.id}/diagnostics.json`,
      { headers }
    );
    assert.equal(diagnosticsExportResponse.status, 200);
    assert.match(diagnosticsExportResponse.headers.get("content-disposition") || "", /attachment/i);
    const diagnosticsExport = await diagnosticsExportResponse.json();
    assert.equal(diagnosticsExport.schemaVersion, 1);
    assert.ok(diagnosticsExport.events.length);
    assert.equal(JSON.stringify(diagnosticsExport).includes("12345"), false);

    const hostileEventResponse = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/diagnostics/events`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        eventType: "provider_response",
        result: "succeeded",
        phase: "patient-12345",
        model: "model-for-12345",
        prompt: "MRN 12345",
        url: "http://fixture.test/patient/12345"
      })
    });
    const hostileEvent = await hostileEventResponse.json();
    assert.equal(hostileEvent.event.eventType, "workflow_action");
    assert.equal(JSON.stringify(hostileEvent).includes("12345"), false);

    const deltaResponse = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "gpt_oss_20b_ollama",
        context: {
          cursor: plan.contextCursor,
          regionHashes: { "chunk:one": "changed", "chunk:stable": "stable" },
          delta: { changedChunks: [{ chunkId: "one", text: "Changed evidence." }], changedElements: [], changedFormValues: [] }
        }
      })
    });
    assert.equal(deltaResponse.status, 200);
    const providerPayload = JSON.stringify(fakeOllama.lastRequest());
    assert.match(providerPayload, /Changed evidence/);
    assert.doesNotMatch(providerPayload, /UNCHANGED_REGION_SENTINEL/);
    const deltaDiagnostics = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/diagnostics`, { headers }).then(response => response.json());
    assert.ok(deltaDiagnostics.cacheHits >= 1);

    fakeOllama.setOutput({
      reply: "Wrong phase field.", done: false, phase: "patient_search", action: null, warnings: [],
      fields: [{ fieldId: "K", status: "found", value: "1", source: "Visible source", sourceDate: "", url: "", snippet: "Direct evidence", note: "" }]
    });
    const outOfPhase = await fetch(planUrl, { method: "POST", headers, body: JSON.stringify({ provider: "gpt_oss_20b_ollama", context }) });
    assert.equal(outOfPhase.status, 400);
    assert.match((await outOfPhase.json()).error, /not allowed during phase patient_search/i);

    fakeOllama.setOutput({ reply: "Observed.", done: false, phase: "patient_search", action: null, fields: [], warnings: [] });
    const hugeContext = {
      fullPage: {
        url: "http://fixture.test/large",
        title: "Large",
        chunks: Array.from({ length: 60 }, (_, index) => ({ chunkId: `large-${index}`, text: "x".repeat(5000) })),
        elements: Array.from({ length: 80 }, (_, index) => ({
          selector: `#large-${index}`,
          frameId: 0,
          text: "control ".repeat(800),
          label: "label ".repeat(800),
          ariaLabel: "aria ".repeat(800)
        })),
        formValues: []
      }
    };
    const oversized = await fetch(planUrl, { method: "POST", headers, body: JSON.stringify({ provider: "gpt_oss_20b_ollama", context: hugeContext }) });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).code, "CONTEXT_BUDGET_EXCEEDED");

    const invalidVisual = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context,
        visualContext: {
          captureId: "invalid",
          coordinateSpace: "document-css-px",
          contentWidth: 100,
          contentHeight: 100,
          tiles: []
        }
      })
    });
    assert.equal(invalidVisual.status, 400);
    assert.equal((await invalidVisual.json()).code, "INVALID_VISUAL_CONTEXT");

    const unsupportedVisual = await fetch(planUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        context,
        visualContext: {
          captureId: "visual-12345678",
          coordinateSpace: "document-css-px",
          contentWidth: 100,
          contentHeight: 100,
          tiles: [{
            index: 0,
            row: 0,
            column: 0,
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            mediaType: "image/png",
            dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
          }]
        }
      })
    });
    assert.equal(unsupportedVisual.status, 409);
    assert.match((await unsupportedVisual.json()).error, /does not support visual fallback/i);

    fakeOllama.setOutput({ reply: "General agent result.", actions: [] });
    const agentResponse = await fetch(`${server.baseUrl}/agent`, {
      method: "POST",
      headers,
      body: JSON.stringify({ task: "Read the fixture", provider: "gpt_oss_20b_ollama", page: context.fullPage })
    });
    assert.equal(agentResponse.status, 200);
    fakeOllama.setOutput({
      reply: "Collection result.", done: true, actions: [], rows: [], fields: [], warnings: [], nextRecordHint: "", stopReason: "complete"
    });
    const collectionResponse = await fetch(`${server.baseUrl}/collection/step`, {
      method: "POST",
      headers,
      body: JSON.stringify({ task: "Collect fixture data", provider: "gpt_oss_20b_ollama", page: context.fullPage, runState: {} })
    });
    assert.equal(collectionResponse.status, 200);
    const generalDiagnostics = await fetch(`${server.baseUrl}/diagnostics/summary`, { headers }).then(response => response.json());
    assert.equal(generalDiagnostics.agent.inputTokens, 11);
    assert.equal(generalDiagnostics.collection.outputTokens, 3);

    fakeOllama.setOutput({ reply: "Observed.", done: false, phase: "patient_search", action: null, fields: [], warnings: [] });
    fakeOllama.setDelay(600);
    const requestsBeforeRace = fakeOllama.requestCount();
    const latePlanPromise = fetch(planUrl, { method: "POST", headers, body: JSON.stringify({ provider: "gpt_oss_20b_ollama", context }) });
    const deadline = Date.now() + 2000;
    while (fakeOllama.requestCount() === requestsBeforeRace && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(fakeOllama.requestCount() > requestsBeforeRace);
    const stoppedResponse = await fetch(`${server.baseUrl}/workflow-runs/${run.id}/stop`, { method: "POST", headers, body: "{}" });
    assert.equal(stoppedResponse.status, 200);
    const latePlan = await latePlanPromise;
    assert.notEqual(latePlan.status, 200);
    assert.equal(fakeOllama.wasAborted(), true);
    const stoppedRunResponse = await fetch(`${server.baseUrl}/workflow-runs/${run.id}`, { headers });
    assert.equal((await stoppedRunResponse.json()).status, "stopped");
  } finally {
    await fakeOllama.close();
    await server.close();
  }
});
