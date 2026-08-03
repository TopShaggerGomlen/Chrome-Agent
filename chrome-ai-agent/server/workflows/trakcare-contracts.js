export const TRAKCARE_CONTRACT_SET = Object.freeze({
  schemaVersion: 1,
  sourceCaptureSha256: "17E7862019922749FFC8722EFF6FB253715BC6FC5095275322932388C9A26B09",
  pages: Object.freeze({
    patient_episode_search: Object.freeze({
      titleIncludes: Object.freeze(["Patient Episode Search"]),
    }),
    patient_list: Object.freeze({
      titleIncludes: Object.freeze(["Patient List"]),
    }),
    episode_list: Object.freeze({
      titleIncludes: Object.freeze(["Episode List"]),
    }),
    episode_registration: Object.freeze({
      titleIncludes: Object.freeze(["Episode Registration"]),
    }),
    active_problems: Object.freeze({
      titleIncludes: Object.freeze(["Active Problems"]),
    }),
    lab_cumulative_results: Object.freeze({
      titleIncludes: Object.freeze(["Lab Cumulative Results"]),
    }),
    laboratory_results: Object.freeze({
      titleIncludes: Object.freeze(["Laboratory Results"]),
      titleIncludesAny: Object.freeze(["Lab Results - All Episode", "Lab Results - All Episodes"]),
    }),
    test_set_results: Object.freeze({
      titleIncludes: Object.freeze(["Test Set Results"]),
    }),
    radiology_results: Object.freeze({
      titleIncludes: Object.freeze(["Radiology Results"]),
    }),
    results_detail: Object.freeze({
      titleIncludes: Object.freeze(["Results Detail"]),
    }),
    current_operation: Object.freeze({
      titleIncludes: Object.freeze(["Current Operation"]),
    }),
    operation_all_episodes: Object.freeze({
      titleIncludes: Object.freeze(["Anaesthetic and Operation", "All Episode"]),
    }),
    operation_record: Object.freeze({
      titleIncludes: Object.freeze(["Operation Record"]),
    }),
    operative_forms: Object.freeze({
      titleIncludes: Object.freeze(["Operative Forms"]),
    }),
    anaesthesia_clearance: Object.freeze({
      titleIncludes: Object.freeze(["Anaesthesia Clearance"]),
      controlIncludesAll: Object.freeze(["ASA Classification"]),
    }),
    medications_administration: Object.freeze({
      titleIncludes: Object.freeze(["Medications Administration"]),
    }),
    all_meds: Object.freeze({
      titleIncludes: Object.freeze(["All Meds"]),
      titleIncludesAny: Object.freeze(["Medication Summary"]),
    }),
    pacs_viewer: Object.freeze({
      titleIncludesAny: Object.freeze(["PACS", "XERO"]),
    }),
  }),
  targets: Object.freeze({
    urn: Object.freeze({
      labels: Object.freeze(["URN"]),
      names: Object.freeze(["RegistrationNo"]),
      roles: Object.freeze(["textbox", ""]),
      tags: Object.freeze(["input"]),
      types: Object.freeze(["text", ""]),
      idPrefixes: Object.freeze(["PAPerson_Find_"]),
    }),
    find: Object.freeze({
      accessibleNames: Object.freeze(["Find"]),
      roles: Object.freeze(["button"]),
      tags: Object.freeze(["button", "input"]),
      types: Object.freeze(["", "button", "submit"]),
      idPrefixes: Object.freeze(["PAPerson_Find_"]),
    }),
  }),
});
