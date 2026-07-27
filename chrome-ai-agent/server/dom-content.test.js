import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contentSource = fs.readFileSync(
  path.join(__dirname, "..", "extension", "content.js"),
  "utf8"
);

class FakeElement {
  constructor(tag, attributes = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.localName = tag.toLowerCase();
    this.attributes = new Map(Object.entries(attributes));
    this.innerText = text;
    this.textContent = text;
    this.children = [];
    this.parentElement = null;
    this.isConnected = true;
    this.disabled = false;
    this.readOnly = false;
    this.isContentEditable = attributes.contenteditable === "true";
    this.events = [];
    this.focused = false;
    this.rect = { width: 120, height: 30 };
    this.computedStyle = { display: "block", visibility: "visible", opacity: "1" };
  }

  append(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? String(this.attributes.get(name)) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  getRootNode() {
    return fakeDocument;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (selector.includes("[hidden]") && (
        current.hasAttribute("hidden") ||
        current.getAttribute("aria-hidden") === "true" ||
        current.hasAttribute("inert")
      )) return current;
      if (selector === "label" && current.tagName === "LABEL") return current;
      if (selector === "form" && current.tagName === "FORM") return current;
      if (selector.includes("script") && ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"].includes(current.tagName)) {
        return current;
      }
      if (selector.includes("input") && ["INPUT", "TEXTAREA"].includes(current.tagName)) return current;
      current = current.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    return descendants(this).filter(element => matchesSelectorGroup(element, selector));
  }

  focus() {
    this.focused = true;
  }

  scrollIntoView() {}

  click() {
    this.events.push("click");
    if (this instanceof FakeInput && ["checkbox", "radio"].includes(this.type)) {
      this.checked = true;
    }
  }

  dispatchEvent(event) {
    this.events.push(event.type);
    return true;
  }
}

class FakeInput extends FakeElement {
  constructor(attributes = {}, value = "") {
    super("input", attributes);
    this._value = value;
    this.checked = false;
    this.labels = [];
  }

  get type() {
    return String(this.getAttribute("type") || "text").toLowerCase();
  }

  get value() {
    return this._value;
  }

  set value(next) {
    this._value = String(next);
  }
}

class FakeTextarea extends FakeElement {
  constructor(attributes = {}, value = "") {
    super("textarea", attributes);
    this._value = value;
    this.labels = [];
  }

  get value() {
    return this._value;
  }

  set value(next) {
    this._value = String(next);
  }
}

class FakeSelect extends FakeElement {
  constructor(attributes = {}, options = []) {
    super("select", attributes);
    this.options = options;
    this.labels = [];
    this._value = options.find(option => option.selected)?.value || options[0]?.value || "";
  }

  get value() {
    return this._value;
  }

  set value(next) {
    this._value = String(next);
    for (const option of this.options) option.selected = option.value === this._value;
  }

  get selectedOptions() {
    return this.options.filter(option => option.selected);
  }
}

class FakeButton extends FakeElement {}
class FakeAnchor extends FakeElement {}

class FakeForm extends FakeElement {
  constructor() {
    super("form");
    this.submitted = false;
  }

  requestSubmit() {
    this.submitted = true;
  }
}

function descendants(root) {
  const output = [];
  for (const child of root.children || []) {
    output.push(child, ...descendants(child));
  }
  return output;
}

function matchesSelectorGroup(element, selector) {
  if (selector === "*") return true;
  if (selector === "a[href]") return element.tagName === "A" && element.hasAttribute("href");
  if (selector === "tr") return element.tagName === "TR";
  if (selector === "th, td") return ["TH", "TD"].includes(element.tagName);
  if (selector.includes("canvas")) return element.tagName === "CANVAS";
  if (selector.includes("img, video")) return ["IMG", "VIDEO"].includes(element.tagName);
  if (selector === "svg") return element.tagName === "SVG";
  if (selector.includes("application/pdf")) return false;
  if (selector.includes("main") || selector.includes("article") || selector.includes("section")) {
    return ["MAIN", "ARTICLE", "SECTION", "FORM", "TABLE", "UL", "OL"].includes(element.tagName);
  }
  return ["A", "BUTTON", "INPUT", "TEXTAREA", "SELECT", "SUMMARY"].includes(element.tagName) ||
    element.isContentEditable;
}

let fakeDocument;

function createHarness() {
  let listener;
  const body = new FakeElement("body");
  const search = body.append(new FakeInput({
    type: "search",
    "aria-label": "Search"
  }, "old query"));
  const password = body.append(new FakeInput({
    type: "password",
    "aria-label": "Password"
  }, "super-secret-value"));
  const hidden = body.append(new FakeInput({
    type: "text",
    "aria-label": "Hidden"
  }, "hidden-value"));
  hidden.rect = { width: 0, height: 0 };
  const region = body.append(new FakeElement("section", { "aria-label": "Details" }, "Visible details"));
  const link = region.append(new FakeAnchor("a", { href: "https://example.com/more" }, "More"));
  link.href = "https://example.com/more";
  const table = region.append(new FakeElement("table"));
  const row = table.append(new FakeElement("tr"));
  row.append(new FakeElement("td", {}, "Name"));
  row.append(new FakeElement("td", {}, "Value"));
  const checkbox = body.append(new FakeInput({
    type: "checkbox",
    "aria-label": "Remember me"
  }));
  const select = body.append(new FakeSelect({ "aria-label": "Country" }, [
    { text: "Choose", value: "", selected: true, disabled: false },
    { text: "Saudi Arabia", value: "SA", selected: false, disabled: false }
  ]));
  const form = body.append(new FakeForm());
  const formInput = form.append(new FakeInput({
    type: "text",
    "aria-label": "Form query"
  }, "before"));
  formInput.form = form;
  const submitButton = form.append(new FakeButton("button", {
    type: "submit",
    "aria-label": "Submit form"
  }));
  const textParent = body.append(new FakeElement("p", {}, "Readable page text"));
  const textNodes = [{ textContent: "Readable page text", parentElement: textParent }];

  fakeDocument = {
    body,
    documentElement: {
      scrollHeight: 1600
    },
    scrollingElement: {
      scrollTop: 0,
      scrollHeight: 1600,
      clientHeight: 800
    },
    title: "Fixture",
    querySelectorAll(selector) {
      return descendants(body).filter(element => matchesSelectorGroup(element, selector));
    },
    createTreeWalker() {
      let index = -1;
      return {
        currentNode: null,
        nextNode() {
          index += 1;
          this.currentNode = textNodes[index] || null;
          return Boolean(this.currentNode);
        }
      };
    },
    getElementById() {
      return null;
    }
  };

  const chrome = {
    runtime: {
      onMessage: {
        addListener(callback) {
          listener = callback;
        }
      }
    }
  };
  const context = {
    chrome,
    console,
    document: fakeDocument,
    location: { href: "https://example.com" },
    window: {
      innerHeight: 800,
      scrollBy({ top }) {
        fakeDocument.scrollingElement.scrollTop += top;
      }
    },
    Element: FakeElement,
    HTMLInputElement: FakeInput,
    HTMLTextAreaElement: FakeTextarea,
    HTMLSelectElement: FakeSelect,
    HTMLButtonElement: FakeButton,
    HTMLAnchorElement: FakeAnchor,
    NodeFilter: { SHOW_TEXT: 4 },
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    InputEvent: class {
      constructor(type) {
        this.type = type;
      }
    },
    getComputedStyle(element) {
      return element.computedStyle;
    },
    crypto: { randomUUID: () => `id-${Math.random()}` },
    Math,
    Date,
    Promise,
    setTimeout,
    clearTimeout
  };
  context.globalThis = context;
  vm.runInNewContext(contentSource, context);

  return {
    search,
    password,
    checkbox,
    select,
    form,
    formInput,
    submitButton,
    region,
    send(message) {
      return new Promise(resolve => {
        const asyncResponse = listener(message, {}, resolve);
        if (asyncResponse === false) {
          // Synchronous listeners call resolve before returning.
        }
      });
    }
  };
}

test("collects visible opaque targets and redacts sensitive values", async () => {
  const harness = createHarness();
  const snapshot = await harness.send({ type: "GET_DOM_SNAPSHOT" });
  const serialized = JSON.stringify(snapshot);

  assert.equal(snapshot.elements.some(element => element.name === "Search"), true);
  assert.equal(snapshot.elements.some(element => element.name === "Hidden"), false);
  assert.equal(snapshot.regions.some(region => region.name === "Details"), true);
  assert.match(snapshot.chunks.join(" "), /Readable page text/);
  assert.doesNotMatch(serialized, /super-secret-value|hidden-value/);
  const password = snapshot.elements.find(element => element.name === "Password");
  assert.equal(password.sensitive, true);
  assert.equal("value" in password, false);
});

test("replaces and verifies text and blocks stale snapshots", async () => {
  const harness = createHarness();
  const snapshot = await harness.send({ type: "GET_DOM_SNAPSHOT" });
  const search = snapshot.elements.find(element => element.name === "Search");
  const result = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "replaceText",
      snapshotId: snapshot.snapshotId,
      localTargetId: search.targetId,
      text: "new query",
      allowSubmit: false
    }
  });

  assert.equal(result.verified, true);
  assert.equal(harness.search.value, "new query");
  assert.deepEqual(harness.search.events, ["input", "change"]);

  const stale = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "replaceText",
      snapshotId: "old-snapshot",
      localTargetId: search.targetId,
      text: "wrong"
    }
  });
  assert.equal(stale.code, "TARGET_STALE");
  assert.equal(stale.fallbackEligible, true);

  const changedRole = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "replaceText",
      snapshotId: snapshot.snapshotId,
      localTargetId: search.targetId,
      expectedRole: "button",
      text: "wrong role"
    }
  });
  assert.equal(changedRole.code, "TARGET_STALE");
});

test("selects options, checks controls once, reads regions, and gates submit", async () => {
  const harness = createHarness();
  const snapshot = await harness.send({ type: "GET_DOM_SNAPSHOT" });
  const find = name => snapshot.elements.find(element => element.name === name);

  const selected = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "selectOption",
      snapshotId: snapshot.snapshotId,
      localTargetId: find("Country").targetId,
      option: "Saudi Arabia"
    }
  });
  assert.equal(selected.verified, true);
  assert.equal(harness.select.value, "SA");

  const checked = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "setChecked",
      snapshotId: snapshot.snapshotId,
      localTargetId: find("Remember me").targetId,
      checked: true
    }
  });
  assert.equal(checked.verified, true);
  assert.equal(harness.checkbox.events.filter(event => event === "click").length, 1);

  const read = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "read",
      snapshotId: snapshot.snapshotId,
      localTargetId: snapshot.regions[0].targetId
    }
  });
  assert.match(read.readResult.text, /Visible details/);
  assert.equal(read.readResult.links[0].href, "https://example.com/more");
  assert.deepEqual(Array.from(read.readResult.rows[0]), ["Name", "Value"]);

  const formTarget = find("Form query");
  const blockedSubmit = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "replaceText",
      snapshotId: snapshot.snapshotId,
      localTargetId: formTarget.targetId,
      text: "submit me",
      submit: true,
      allowSubmit: false
    }
  });
  assert.equal(blockedSubmit.code, "SUBMIT_NOT_ALLOWED");
  assert.equal(harness.form.submitted, false);

  const blockedClickSubmit = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "click",
      snapshotId: snapshot.snapshotId,
      localTargetId: find("Submit form").targetId,
      allowSubmit: false
    }
  });
  assert.equal(blockedClickSubmit.code, "SUBMIT_NOT_ALLOWED");

  const submitted = await harness.send({
    type: "RUN_DOM_ACTION",
    action: {
      type: "replaceText",
      snapshotId: snapshot.snapshotId,
      localTargetId: formTarget.targetId,
      text: "submit me",
      submit: true,
      allowSubmit: true
    }
  });
  assert.equal(submitted.submitted, true);
  assert.equal(harness.form.submitted, true);
});
