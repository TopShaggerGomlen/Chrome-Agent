export const UROLITHIASIS_FIELD_CONTRACTS = Object.freeze({
  K: { name: "DM", rule: "1 when diabetes mellitus is present in Active Problems or Anaesthesia Clearance comments; otherwise 0." },
  M: { name: "HTN", rule: "1 when hypertension is present in Active Problems or Anaesthesia Clearance comments; otherwise 0." },
  N: { name: "CVD", rule: "1 when cardiovascular disease is present; IHD and ischemic heart disease count." },
  V: { name: "BPH", rule: "1 when benign prostatic hyperplasia is present; otherwise 0." },
  W: { name: "Prostatic Medications", rule: "Write Tamsulosin when BPH=1; write N/A when BPH=0." },
  P: { name: "Recurrent UTI >=2/6mo", rule: "1 only when the latest pre-op urine culture and the culture immediately before it are both Positive; otherwise 0." },
  Q: { name: "Recent Abx <3mo", rule: "Set to the same 0/1 value as P." },
  R: { name: "Indwelling Catheter", rule: "1 when operative notes show Foley's or another indwelling catheter used for the index surgery; otherwise 0." },
  L: { name: "HgbA1c (%)", rule: "Use the HbA1c result closest before surgery; if no HbA1c exists at all, use N/A." },
  AF: { name: "Preop Urine Culture", rule: "Use the urine culture closest before surgery: Negative for no growth, Positive for growth." },
  AI: { name: "Date of Urine Culture", rule: "Use the collection date of the pre-op urine culture selected for AF." },
  AH: { name: "Repeat Urine Culture", rule: "1 when any two urine cultures occur within a 7-day span; otherwise 0." },
  AG: { name: "Treated with Antibiotic", rule: "Use N/A when AF is Negative; use 1 when AF is Positive." },
  AD: { name: "Urine pH", rule: "Use urine pH from the latest URINE EXAMINATION before surgery." },
  AE: { name: "Urine Sp. Gravity", rule: "Use specific gravity from the latest URINE EXAMINATION before surgery." },
  AC: { name: "UA: Pyuria (WBC/HPF)", rule: "Use WBC In Urine from the latest URINE EXAMINATION before surgery and preserve ranges such as 0-2 as text." },
  AB: { name: "UA: Nitrite", rule: "Use 0 for Negative or 1 for Positive from the latest URINE EXAMINATION before surgery." },
  AA: { name: "Date of Creatinine Test", rule: "Use the date of Creatinine, Blood closest before surgery; if absent, use the closest pre-op Renal Profile date." },
  BF: { name: "Perinephric Stranding", rule: "From the CT KUB closest before surgery, use 1 when perinephric fat stranding is present; otherwise 0." },
  BG: { name: "Anatomical Anomaly", rule: "From the closest pre-op CT KUB, use 1 for a congenital anomaly. Hydronephrosis from a stone and simple renal cysts are not anomalies." },
  BH: { name: "Specify Anomaly", rule: "State the anomaly type when BG=1; otherwise N/A." },
  AL: { name: "Date of CT Pre-op", rule: "Use the date of the CT KUB closest before surgery." },
  S: { name: "Previous Stone Surg.", rule: "Use the most recent PCNL or URS before the index surgery; JJ-stent insertion alone does not count. If none, N/A." },
  T: { name: "Date of Prev. Surgery", rule: "Use the date of the previous surgery selected for S; otherwise N/A." },
  X: { name: "Prostatic Surgery", rule: "1 when any prostate-related operation appears in history; otherwise 0." },
  Y: { name: "ASA Score", rule: "Use the numeric ASA Classification from the clearance closest on/before surgery; if empty, inspect the previous clearance." },
  CE: { name: "Est. Blood Loss (mL)", rule: "Read the Operation Record form value for Estimated Blood Loss; zero is valid." },
  BP: { name: "UAS Used", rule: "1 when index operation notes mention a ureteral or ureteric access sheath; otherwise 0." },
  BO: { name: "Prophylactic Abx", rule: "1 when All Meds shows surgical prophylaxis started the day before surgery or a pre-op same-day antibiotic; otherwise 0." },
  CS: { name: "Post-op 1st Image Type", rule: "Use the first CT KUB after surgery within 30 days. If none exists, N/A; never substitute ultrasound." },
  CT: { name: "Date of 1st Post-op Image", rule: "Use the date of the first CT KUB after surgery within 30 days; if none, N/A." },
  CU: { name: "Residual Stone", rule: "From the first post-op CT KUB within 30 days, use 1 when residual stone is present and 0 when absent; if no CT exists, N/A." },
  CV: { name: "Residual Stone Size (mm)", rule: "Use residual stone size when present; use N/A when no stone or no post-op CT exists." },
  CW: { name: "Post-op Hydronephrosis", rule: "From the first post-op CT KUB within 30 days, use 1 when hydronephrosis is present and 0 when absent; if no CT exists, N/A." },
  CN: { name: "Discharge on Abx", rule: "In All Meds, use the Priority column to identify items classified as discharge medications for the index admission through surgery date +5 days. Use 1 if any is an antibiotic; otherwise 0." },
  CO: { name: "Discharge Abx - Specify", rule: "In All Meds, use the Priority column to identify discharge medications for the index admission through surgery date +5 days, and record the antibiotic drug name when CN=1; otherwise N/A." }
});

export function fieldContractsForGoal(goal) {
  return (goal?.fieldIds || []).map(id => ({
    id,
    ...UROLITHIASIS_FIELD_CONTRACTS[id]
  })).filter(contract => contract.name && contract.rule);
}
