const fs = require("fs");
const path = require("path");
const d = require("docx");
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, ImageRun, PageBreak, Header, Footer, PageNumber,
  TableOfContents, LevelFormat, TabStopType, VerticalAlign,
} = d;

const F = __dirname;
const FIG = path.join(F, "fig");
const CW = 9638; // content width (A4, 2 cm margins)
const FONT = "Calibri";
const NAVY = "17375E";

// ---------- inline markup: **bold**, *italic*, [[placeholder]], _{sub}, ^{sup}
function runs(text, base = {}) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|\[\[[^\]]+\]\]|_\{[^}]+\}|\^\{[^}]+\})/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new TextRun({ text: text.slice(last, m.index), ...base }));
    const t = m[0];
    if (t.startsWith("**")) out.push(new TextRun({ text: t.slice(2, -2), bold: true, ...base }));
    else if (t.startsWith("[[")) out.push(new TextRun({ text: "[" + t.slice(2, -2) + "]", highlight: "yellow", bold: true, ...base }));
    else if (t.startsWith("_{")) out.push(new TextRun({ text: t.slice(2, -1), subScript: true, ...base }));
    else if (t.startsWith("^{")) out.push(new TextRun({ text: t.slice(2, -1), superScript: true, ...base }));
    else out.push(new TextRun({ text: t.slice(1, -1), italics: true, ...base }));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun({ text: text.slice(last), ...base }));
  return out;
}
const P = (text, opts = {}) => new Paragraph({ children: runs(text, opts.run || {}), spacing: { after: 120 }, alignment: opts.align || AlignmentType.JUSTIFIED, ...(opts.p || {}) });
const H1 = (t, pageBreak = true) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(t)], pageBreakBefore: pageBreak });
const H2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(t)] });
const H3 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(t)] });
const B = (t, level = 0) => new Paragraph({ children: runs(t), numbering: { reference: "bul", level }, spacing: { after: 60 }, alignment: AlignmentType.LEFT });
const N = (t, ref = "num") => new Paragraph({ children: runs(t), numbering: { reference: ref, level: 0 }, spacing: { after: 60 } });

let tableNo = 0, figNo = 0;
const tables = [], figures = [];
function caption(kind, text) {
  const n = kind === "Table" ? ++tableNo : ++figNo;
  (kind === "Table" ? tables : figures).push(`${kind} ${n} – ${text}`);
  return new Paragraph({
    children: [new TextRun({ text: `${kind} ${n}: `, bold: true, size: 20 }), ...runs(text, { size: 20 })],
    alignment: AlignmentType.CENTER, spacing: { before: kind === "Table" ? 160 : 60, after: kind === "Table" ? 60 : 200 },
    keepNext: kind === "Table",
  });
}
const border = { style: BorderStyle.SINGLE, size: 4, color: "A6B0BF" };
const borders = { top: border, bottom: border, left: border, right: border };
function table(headers, rows, widths, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  widths = widths.map((w) => Math.round((w * CW) / total));
  widths[widths.length - 1] += CW - widths.reduce((a, b) => a + b, 0);
  const cell = (txt, i, head, shade) => new TableCell({
    borders, width: { size: widths[i], type: WidthType.DXA },
    shading: head ? { fill: "DCE6F2", type: ShadingType.CLEAR, color: "auto" } : shade ? { fill: shade, type: ShadingType.CLEAR, color: "auto" } : undefined,
    margins: { top: 50, bottom: 50, left: 90, right: 90 }, verticalAlign: VerticalAlign.TOP,
    children: String(txt).split("\n").map((line) => new Paragraph({ children: runs(line, { size: 19, bold: head || undefined }), spacing: { after: 0, line: 252 } })),
  });
  const trs = [new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((h, i) => cell(h, i, true)) })];
  rows.forEach((r) => {
    const shade = opts.shadeLast && r === rows[rows.length - 1] ? "F2F2F2" : undefined;
    trs.push(new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, i, false, shade)) }));
  });
  return new Table({ width: { size: CW, type: WidthType.DXA }, columnWidths: widths, rows: trs });
}
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
function figure(file, widthPx, cap) {
  const f = path.join(FIG, file);
  const { w, h } = pngSize(f);
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120, after: 60 },
      children: [new ImageRun({ type: "png", data: fs.readFileSync(f), transformation: { width: widthPx, height: Math.round((widthPx * h) / w) } })] }),
    caption("Figure", cap),
  ];
}
function placeholderFigure(cap, note) {
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200, after: 60 }, keepNext: true,
      border: { top: border, bottom: border, left: border, right: border },
      children: [new TextRun({ text: note, highlight: "yellow", bold: true })] }),
    caption("Figure", cap),
  ];
}
// Equations (Word Equation Editor objects) with a number at the right margin
const MR = (t) => new d.MathRun(t);
const frac = (n, dd) => new d.MathFraction({ numerator: n, denominator: dd });
const sub = (b, s) => new d.MathSubScript({ children: [MR(b)], subScript: [MR(s)] });
function eq(children, n) {
  return new Paragraph({
    tabStops: [{ type: TabStopType.CENTER, position: CW / 2 }, { type: TabStopType.RIGHT, position: CW }],
    spacing: { before: 80, after: 120 },
    children: [new TextRun("\t"), new d.Math({ children }), new TextRun(`\t(${n})`)],
  });
}

// =====================================================================================
const REPO = "https://github.com/Zkyshawnm/uyku-apnesi-on-tarama";
const members = [
  ["Özge Güher", "220504031", "SE (CE and EE role)", "Team leader and integrator: hardware, ESP32 firmware, signal processing and analysis, validation, testing, report"],
  ["Eslemnur Ceylan", "220504023", "SE (CE role)", "Android app and setup experience: WebView app, server discovery, setup guide"],
  ["Roni Akın", "220504010", "SE (CE role)", "Web interface: report, charts, trend, breath-hold and FAQ pages"],
  ["Anıl Aydeniz", "220504045", "SE (CE role)", "Server and data: FastAPI back end, database, accounts, consent, export and deletion"],
  ["Fardosa Mohamed Ahmed", "240506532", "BME", "Physiology, thresholds, human factors, validation protocol and ethics"],
];

const body = [];
const add = (...xs) => xs.flat().forEach((x) => body.push(x));

// ---------------- COVER ----------------
add(
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 600, after: 80 }, children: [new TextRun({ text: "Electrical Engineering   ·   Computer Engineering   ·   Biomedical Engineering", color: "5F6B7A", size: 20 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: "Interdisciplinary Design Project", size: 28, color: NAVY })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 400 }, children: [new TextRun({ text: "Final Project Technical Report", bold: true, size: 44, color: NAVY })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 500 }, children: [new TextRun({ text: "Low-Cost Home Pre-Screening Device for Obstructive Sleep Apnea Based on Overnight Pulse Oximetry", bold: true, size: 32 })] }),
  table(["Item", "Details"], [
    ["Project title", "Low-Cost Home Pre-Screening Device for Obstructive Sleep Apnea Based on Overnight Pulse Oximetry"],
    ["Team number / name", "Team 24"],
    ["Product type", "Hybrid: instrument with embedded firmware (MAX30102 finger sensor + ESP32) and a user application (web application served from the user's laptop, also packaged as an Android app)"],
    ["Supervisor", "Prof. Naim Mahmood Musleh Ajlouni"],
    ["Course code and term", "1400411003 Interdisciplinary Design Project, Section 2, Fall 2026"],
    ["Submission date", "13 December 2026 (Week 13)"],
    ["Repository link", REPO],
  ], [28, 72]),
  new Paragraph({ spacing: { after: 200 }, children: [] }),
  table(["Team member (full name)", "Student ID", "Discipline", "Main responsibility in the project"], members, [24, 16, 14, 46]),
  P("*SE = Software Engineering. The team has no EE student; the electrical work is small (3.3 V wiring, LED settings, USB power) and is covered by the team leader with the BME member (Section 1.4). Every member listed here also appears in the contribution table in Section 10.2.*", { run: { size: 18 } }),
);

// ---------------- DECLARATION ----------------
add(
  H1("Declaration of Originality"),
  P("We, the undersigned, declare that this report and the product it describes are our own work. All material taken from other sources, including figures, code, circuit designs and text, has been acknowledged and referenced. Any use of software tools, including AI tools, is described in Section 10.4."),
  table(["Name", "Student ID", "Signature", "Date"], members.map((m) => [m[0], m[1], m[0], "13/12/2026"]), [34, 20, 26, 20]),
);

// ---------------- ABSTRACT ----------------
add(
  H1("Abstract"),
  P("Most adults with obstructive sleep apnea (OSA) are never diagnosed, because the first step, an overnight sleep study, is costly and hard to reach on suspicion alone. Team 24 built a hybrid pre-screening product: a MAX30102 red/infrared finger sensor read by an ESP32 at 26.4 samples per second, firmware with a 5-minute ring buffer that uploads over Wi-Fi to a FastAPI/SQLite server on the user's own laptop, and a web and Android application that computes per-second SpO₂, counts desaturations of ≥ 3 points lasting ≥ 10 s against a personal baseline (ODI3), combines the result with the STOP-Bang questionnaire and produces a plain-language morning report that states it is not a diagnosis. The product was verified with synthetic nights, 25 public polysomnography nights (UCDDB), a real night recorded by a team member, forced server outages and guided breath-hold tests. On synthetic nights the mean ODI error was 3.9% (target ≤ 10%). On UCDDB the adopted cut-off ODI3 ≥ 10 gave 86% sensitivity and 82% specificity for AHI ≥ 15 in leave-one-out testing (targets 85% / 60%). The real night produced 461,728 samples over 4.85 h with no gap longer than 43 ms and 99.5% valid signal, but missed the 6-hour target. A 271-second server outage lost no samples. The breath-hold test detected a drop of ≥ 3 points in 5 of 9 recorded attempts (target 80%). Usability testing with volunteers awaits approval. The product meets its accuracy, data-integrity and privacy requirements on the evidence collected; overnight duration, breath-hold sensitivity and usability remain open."),
  P("**Keywords:** obstructive sleep apnea, pulse oximetry, oxygen desaturation index, ESP32, home screening, STOP-Bang", { align: AlignmentType.LEFT }),
);

// ---------------- TOC ----------------
const tocStart = body.length;
add(
  H1("Table of Contents"),
  new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-2" }),
);
const LOF_INDEX = body.length; // filled later
add(H2("List of Figures"));
body.push("__FIGURES__");
add(H2("List of Tables"));
body.push("__TABLES__");
add(
  H2("List of Abbreviations"),
  table(["Abbreviation", "Meaning"], [
    ["AASM", "American Academy of Sleep Medicine"], ["AC / DC", "Pulsatile / steady component of the PPG signal"], ["AHI", "Apnea–hypopnea index (events per hour of sleep)"],
    ["API", "Application programming interface"], ["BME", "Biomedical engineering"], ["BMI", "Body-mass index"], ["BOM", "Bill of materials"],
    ["CE / EE / SE", "Computer / electrical / software engineering"], ["CSV / JSON", "Comma-separated values / JavaScript Object Notation"],
    ["ESP32", "Espressif dual-core Wi-Fi microcontroller"], ["FIFO", "First-in first-out buffer"], ["HTTP", "Hypertext Transfer Protocol"], ["I²C", "Inter-integrated circuit serial bus"],
    ["IR", "Infrared"], ["KVKK", "Turkish Law No. 6698 on the Protection of Personal Data"], ["LED", "Light-emitting diode"], ["MCU", "Microcontroller unit"],
    ["mDNS", "Multicast domain name system"], ["ODI3 / ODI4", "Oxygen desaturation index: drops of ≥ 3 / ≥ 4 points per hour of valid recording"],
    ["OSA", "Obstructive sleep apnea"], ["PI", "Perfusion index (AC/DC of the IR channel)"], ["PPG", "Photoplethysmography"], ["PSG", "Polysomnography"],
    ["RSSI", "Received signal strength indicator"], ["SpO₂", "Peripheral oxygen saturation measured by pulse oximetry"], ["SUS", "System Usability Scale"],
    ["UCDDB", "St. Vincent's University Hospital / University College Dublin Sleep Apnea Database"],
  ], [25, 75]),
);

// ---------------- 1 INTRODUCTION ----------------
add(
  H1("1  Introduction"),
  H2("1.1  Background and real need"),
  P("Obstructive sleep apnea is a repeated collapse of the upper airway during sleep. Each apnea or hypopnea reduces airflow for at least 10 seconds and is usually followed by a fall in blood oxygen and a brief arousal. Untreated OSA is linked to hypertension, cardiovascular disease, daytime sleepiness and traffic accidents. An estimated 936 million adults aged 30–69 have OSA worldwide, 425 million of them moderate to severe [1]. Most are never diagnosed: in an early cohort, 82% of men and 93% of women with moderate-to-severe OSA had no diagnosis [2]."),
  P("The **apparent need** is a cheaper polysomnography machine. The **real need** is different. Diagnosis requires polysomnography (PSG) or a validated home sleep apnea test interpreted by a clinician, and questionnaires alone are not enough [3]; a student team can neither build nor certify such a device. The bottleneck is the step before diagnosis: people do not know that their symptoms matter, and an overnight laboratory study is a large step to take on suspicion alone. The most characteristic overnight sign of OSA that a low-cost sensor can record is repeated oxygen desaturation of ≥ 3% [4]. The oxygen desaturation index (ODI) from overnight oximetry has high sensitivity but only moderate specificity for moderate-to-severe OSA [8], which makes it suitable for screening, not diagnosis. The STOP-Bang questionnaire adds risk factors that a sensor cannot see [5], [16]."),
  P("Since Assignment 1 the team has confirmed this view with its own data. On 25 real PSG nights the team's algorithm, applied to the hospital oximeter signal, tracked the clinical AHI closely (Spearman 0.87), while a 4.85-hour night recorded with the team's own sensor on a healthy member produced no events, as expected (Section 7)."),
  P("**Real need:** adults who may have OSA need a low-cost, easy and private way to collect objective overnight evidence at home, combined with a validated risk questionnaire, so that they know whether to seek a clinical sleep study. The product must say clearly that it does not diagnose."),
  H2("1.2  Problem statement"),
  P("Adults with symptoms or risk factors of obstructive sleep apnea need a way to obtain, at home and at low cost, a reliable overnight measure of oxygen desaturation events combined with a validated risk questionnaire, because the clinical pathway starts with an expensive study they are unlikely to request on suspicion alone, under the constraints that the product must be usable without help, must keep health data under the user's control and must not claim to diagnose."),
  H2("1.3  Aim and objectives"),
  P("**Aim:** to design, build and verify a low-cost hybrid device that records overnight pulse oximetry at home and turns it into a plain-language pre-screening report. Table 1 lists the objectives."),
  table(["#", "Objective", "Linked criterion / requirement"], [
    ["O1", "Record red and IR PPG for a whole night (≥ 6 h, ≥ 80% valid seconds) without losing data during network outages of up to 5 minutes", "C1 / R1, R2, R3"],
    ["O2", "Count desaturation events with an ODI error of ≤ 10% on known data, reject motion artifacts, and detect real desaturations in ≥ 80% of breath-hold trials", "C2 / R4, R5, R6"],
    ["O3", "Agree with clinical PSG scoring: sensitivity ≥ 85% and specificity ≥ 60% for AHI ≥ 15", "C3 / R7"],
    ["O4", "Let a non-expert set up the device in ≤ 5 min (SUS ≥ 70) and understand the report (≥ 80% correct)", "C4 / R8, R9"],
    ["O5", "Keep the bill of materials at ≤ ₺1,500 per device", "C5 / R10"],
    ["O6", "Process health data only with explicit consent, store it only locally with full export and deletion, and state on every report that it is not a diagnosis", "C6 / R11, R12"],
  ], [8, 67, 25]),
  caption("Table", "Objectives and their links to the Assignment 1 success criteria and Assignment 2 requirements"),
  H2("1.4  Product type and scope"),
  P("**Product type: hybrid (instrument with embedded firmware and a user application).** The physical instrument is a MAX30102 finger sensor wired to an ESP32 board. The firmware samples, buffers and uploads the signal. The user application is a web application served from the user's own laptop and also packaged as a small Android app."),
  P("**In scope:** sensor hardware and wiring; ESP32 firmware; signal processing (SpO₂, heart rate, artifact rejection, baseline, desaturation events, ODI); STOP-Bang questionnaire and combined risk category; morning report, doctor printout, trends and FAQ; accounts, consent, export and deletion; validation with synthetic nights, a public PSG dataset, team-member recordings and breath-hold tests."),
  P("**Out of scope:** any diagnosis or clinical use; calibration against a reference oximeter (screening relies on drops from the person's own baseline, Section 3.1); recordings on patients; cloud storage; a certified medical device. Recordings and breath-hold tests were done only by team members on themselves. Tests with volunteers require instructor approval first (Section 7.4)."),
  P("**Disciplines.** The team has four Software Engineering students covering the CE role and one BME student. There is no EE student; the electrical work is limited to low-voltage parts and is covered by the team leader with the BME member checking skin contact and optical safety."),
  H2("1.5  Report outline"),
  P("Section 2 restates the final requirements and the changes since Assignment 2. Section 3 gives the theory and related work. Section 4 summarises the concept selection. Section 5 describes the detailed design of the hardware, firmware, application and interfaces. Section 6 covers the build and the problems solved. Section 7 presents the tests and results, including failed and open tests. Sections 8–10 cover safety and ethics, cost and project management, and Section 11 concludes. The user manual and supporting material are in the appendices."),
);

// ---------------- 2 REQUIREMENTS ----------------
const reqRows = [
  ["R1", "The system shall record a whole night", "≥ 6 h recorded; ≥ 80% of seconds valid", "Must", "Test T1"],
  ["R2", "The system shall lose no data during network problems", "0 samples lost for outages ≤ 5 min; recovery ≤ 60 s after a firmware hang", "Must", "Test T2"],
  ["R3", "The system shall sample fast enough for the pulse wave", "≥ 25 samples/s per channel", "Must", "Test T3"],
  ["R4", "The system shall count desaturation events correctly", "ODI error ≤ 10% on synthetic nights (3–35 events/h)", "Must", "Test T4"],
  ["R5", "The system shall detect a real desaturation", "Drop ≥ 3 points detected in ≥ 80% of breath-holds", "Should", "Test T5"],
  ["R6", "The system shall reject motion artifacts", "No lowest SpO₂ < 80% caused by artifact on synthetic nights with motion", "Should", "Test T6"],
  ["R7", "The system shall agree with clinical scoring", "Sensitivity ≥ 85%, specificity ≥ 60% for AHI ≥ 15", "Must", "Test T7"],
  ["R8", "The system shall be easy to set up", "Setup ≤ 5 min; SUS ≥ 70; n ≥ 8", "Should", "Test T8"],
  ["R9", "The report shall be understood", "≥ 80% state risk category and next step correctly", "Should", "Test T9"],
  ["R10", "The device shall be low cost", "BOM ≤ ₺1,500 per device", "Must", "Inspection T10"],
  ["R11", "The system shall protect health data", "Explicit consent; local storage only; full export and deletion", "Must", "Test T11"],
  ["R12", "The system shall never claim a diagnosis", "100% of report screens and printouts carry the statement", "Must", "Inspection T12"],
];
add(
  H1("2  Requirements and Success Criteria"),
  P("The final requirement specification is carried forward unchanged from Assignment 2, Section 1. The twelve requirements turn the six Assignment 1 success criteria (C1–C6) into measurable targets; eight are Must. Table 2 lists them; every requirement has a test in Section 7 (T1–T12, numbered after the requirement they verify)."),
  H2("2.1  Final requirement specification"),
  table(["ID", "Requirement", "Metric and target", "Priority", "Verification (test ID)"], reqRows, [7, 30, 35, 10, 18]),
  caption("Table", "Final requirement specification (unchanged IDs and targets from Assignment 2)"),
  P("*Priority: Must = the product fails without it; Should = important but negotiable.*", { run: { size: 19 } }),
  H2("2.2  Requirement change log since Assignment 2"),
  P("No requirement was added, removed or given a new target after Week 8. The changes in Table 3 concern how two requirements are verified and one design decision that was already reported in Assignment 2."),
  table(["ID", "Change (added / modified / removed)", "Reason and evidence"], [
    ["R5", "Modified procedure, same target: the breath-hold instruction now says \"breathe out normally, then hold\"; the drop is computed from SpO₂ values that are not clipped at 100; a motion filter removes jumps ≥ 4 points/s and gaps > 2.5 s.", "Two holds taken after a deep breath gave drops of only 0.6 and 0.7 points (Table 15): a full lung delays desaturation, and clipping at 100 hid part of the drop when the baseline read above 100. One trial contained a motion artifact of 15.5 points (Section 6.3)."],
    ["R7", "No change in target; the screening cut-off ODI3 ≥ 10 (instead of 15) adopted in Assignment 2 is kept.", "At ODI3 ≥ 15 sensitivity was 79%, below the 85% target; ODI3 ≥ 10 meets it in leave-one-out testing (Section 7.3.4). Approved by the BME member."],
    ["R2", "No change; the test was split into a server-outage test (done) and a Wi-Fi-off and watchdog-hang test (still to run).", "Stopping the server is the cleanest way to block uploads while the firmware keeps sampling (Section 7.3.2)."],
  ], [8, 46, 46]),
  caption("Table", "Requirement change log since Assignment 2"),
  H2("2.3  Constraints and applicable standards"),
  B("**Cost:** ≤ ₺1,500 per device, using the user's existing laptop as the server (R10)."),
  B("**Time:** a working, tested prototype by Week 13 with student-level resources."),
  B("**Power and safety:** 5 V USB only, 3.3 V at the finger, no mains voltage and no charging circuit on the body; LED average current ≈ 0.5 mA per LED (Section 5.2)."),
  B("**Comfort:** worn for a whole night without disturbing sleep; no light or sound from the device."),
  B("**Regulatory:** the prototype is a course project and is not placed on the market. A product giving information for the diagnosis of OSA would be a medical device under the Turkish Medical Device Regulation, aligned with EU MDR 2017/745 [14], most likely class IIa."),
  B("**Data protection:** health data is a special category under KVKK Article 6 and may be processed only with explicit consent [11]."),
  P("Table 4 lists the standards applied and how they shaped the design."),
  table(["Standard", "How it affected the design"], [
    ["ISO 80601-2-61 – pulse oximeter equipment [12]", "Defines accuracy testing against a reference (arterial blood gas or calibrated simulator). The prototype cannot meet this, so it reports SpO₂ as approximate and bases screening on relative drops (ODI), not absolute values."],
    ["IEC 60601-1 – basic safety of medical electrical equipment [13]", "Guided the low-voltage choices: USB 5 V from a certified adapter or laptop, 3.3 V at the patient-contact part, no conductive contact with skin, no battery charging on the body."],
    ["IEC 62366-1 – usability engineering [15]", "Basis for the human-factors design (Section 5.4) and for the planned summative usability test with SUS and comprehension questions (Section 7.4)."],
    ["AASM scoring manual [4]", "Event definition: drop ≥ 3% lasting ≥ 10 s; severity bands 5/15/30 events/h."],
    ["IEEE 802.11 (Wi-Fi, 2.4 GHz) and HTTP/JSON", "ESP32 supports 2.4 GHz only; setup guide asks users to enable 2.4 GHz or \"maximize compatibility\" on a phone hotspot."],
    ["KVKK Law No. 6698 [11]", "Explicit consent page before any recording, local storage, JSON export and complete deletion."],
  ], [34, 66]),
  caption("Table", "Standards applied and their effect on the design"),
);

// ---------------- 3 BACKGROUND ----------------
add(
  H1("3  Background and Related Work"),
  H2("3.1  Underlying theory"),
  H3("Pulse oximetry and the ratio of ratios"),
  P("A pulse oximeter shines red (≈ 660 nm) and infrared (≈ 880 nm) light into the fingertip and measures the light that returns to a photodiode [6], [17]. Oxygenated and deoxygenated haemoglobin absorb the two wavelengths differently. Each heartbeat adds a small pulsatile volume of arterial blood, which gives each channel a small AC component on top of a large DC component from tissue, venous blood and the non-pulsatile arterial blood. Dividing AC by DC removes the effect of LED brightness and tissue thickness, and the ratio of the two normalised signals depends mainly on arterial oxygen saturation:"),
  eq([MR("R="), frac([sub("AC", "red"), MR("/"), sub("DC", "red")], [sub("AC", "IR"), MR("/"), sub("DC", "IR")])], 1),
  P("SpO₂ is obtained from R with an empirical calibration curve. The prototype uses the linear approximation common in the literature [17]:"),
  eq([sub("SpO", "2"), MR("≈110−25R  (%)")], 2),
  P("This curve is **not** calibrated for our sensor, finger strap or users; absolute values may be off by several percent and may also be biased by skin pigmentation and low perfusion [7]. The product therefore bases its screening on **drops from the person's own baseline**, which a constant calibration offset does not change. In software, AC is the standard deviation of the band-pass filtered signal (0.7–3.5 Hz, second-order Butterworth, zero-phase) and DC is the mean of the raw signal, both over a 4-second window, evaluated once per second."),
  H3("Heart rate"),
  P("Heart rate is taken from the IR channel. Because more blood in the fingertip absorbs more IR light, each beat appears as a trough; the troughs are found with a minimum distance of 0.33 s (≤ 180 beats/min) and a prominence threshold, and the beat-to-beat intervals are converted to beats per minute and smoothed with a 5-beat median."),
  H3("Desaturation events and the oxygen desaturation index"),
  P("Following the AASM hypopnea rule [4], an event is a fall of at least 3 percentage points below the baseline that lasts at least 10 seconds. The baseline b(t) at each second is the 90th percentile of the cleaned SpO₂ over the previous 120 s (with at least 30 valid seconds). The ODI is the number of events N per hour of valid recording T_{valid}:"),
  eq([sub("ODI", "3"), MR("="), frac([MR("N")], [sub("T", "valid"), MR(" (h)")])], 3),
  P("ODI is counted per hour of valid recording, whereas AHI is counted per hour of sleep and also includes hypopneas that end in an arousal without a desaturation. ODI3 is therefore expected to read lower than AHI, which the UCDDB comparison confirms (Section 7.3.4)."),
  H3("Sampling requirement"),
  P("Heart rates up to 210 beats/min have a fundamental of 3.5 Hz, the top of the band-pass filter. The Nyquist criterion requires a sampling rate above twice this:"),
  eq([sub("f", "s"), MR(">2×3.5 Hz=7 samples/s")], 4),
  P("The sensor samples at 100 Hz and averages 4 samples, giving a nominal 25 samples/s; the firmware reads every 38 ms, which gives about 26.3 samples/s, a margin of about 3.7 over the Nyquist limit."),
  H3("STOP-Bang"),
  P("STOP-Bang has eight yes/no items: Snoring, Tiredness, Observed apnea, high blood Pressure, BMI > 35, Age > 50, Neck circumference > 40 cm and male Gender. A score of 0–2 is low, 3–4 intermediate and 5–8 high risk; two or more STOP items together with male sex, BMI > 35 or neck > 40 cm also count as high risk [16]. Score ≥ 3 has high sensitivity but low specificity [5], so the product uses it only as a second, independent signal."),
  H2("3.2  Existing solutions and research"),
  table(["Existing product / study [ref]", "What it does well", "Limitation that our product addresses"], [
    ["In-laboratory polysomnography [3]", "Gold standard: EEG, airflow, effort and SpO₂, scored by experts", "Hospital-based, referral and waiting time; a large step on suspicion alone. Our product helps decide who should go for one."],
    ["Home sleep apnea test (HSAT) [3]", "Clinical-grade airflow, effort and SpO₂ at home, scored by a clinician", "Must be prescribed; not a self-initiated first step."],
    ["Consumer ring or wrist oximeters (e.g. Wellue O2Ring)", "Comfortable overnight SpO₂ and heart-rate logging with an app", "About five times our parts cost; report raw oxygen data without a combined questionnaire risk or next steps; data in a vendor cloud."],
    ["Samsung Galaxy Watch sleep-apnea feature [10]", "FDA-authorised screening for moderate-to-severe OSA over two nights; clearly non-diagnostic", "Requires a recent smartwatch and phone ecosystem; data leaves the user's devices."],
    ["Overnight oximetry accuracy studies [8]", "ODI3 shows sensitivity above 90% for moderate-to-severe OSA", "Specificity only about 40–60%; they validate clinical oximeters, not a low-cost sensor with a home user."],
    ["STOP-Bang questionnaire [5], [16]", "Free, fast, high sensitivity", "Low specificity on its own; no physiological measurement."],
  ], [28, 32, 40]),
  caption("Table", "Existing solutions and the gap each leaves"),
  H2("3.3  Gap addressed by this project"),
  P("As Table 5 shows, no existing option combines all of the following: a physiological overnight measurement, a validated questionnaire, a plain-language report with next steps, a parts cost of under ₺1,000, and data that never leaves the user's own computer. Clinical tests are diagnostic but require a referral; consumer wearables measure the right signal but are expensive, cloud-based and leave interpretation to the user; questionnaires are cheap but cannot measure apnea. Our product fills the space before the clinic: an objective, private and understandable first step that tells the user whether to seek a sleep study, and says plainly that it is not a diagnosis."),
);

// ---------------- 4 CONCEPT SELECTION ----------------
add(
  H1("4  Concept Selection Summary"),
  H2("4.1  Concepts considered"),
  table(["Concept", "Short description", "Main reason it was / was not selected"], [
    ["C1 – Finger Oximetry Logger", "MAX30102 finger sensor + ESP32 uploading over Wi-Fi to a server on the user's laptop; ODI from a personal baseline, combined with STOP-Bang in a morning report", "**Selected.** Only concept that measures the physiological effect of apnea and can be validated against clinical data (UCDDB)."],
    ["C2 – Chest Breathing and Snoring Monitor", "Chest-worn accelerometer for breathing pauses and a microphone for snoring", "Not selected: chest motion ≈ 1.3 mg against ≈ 0.4 mg sensor noise (SNR ≈ 3); obstructive apneas often keep chest effort; audio raises privacy concerns; no matching dataset."],
    ["C3 – Smartphone Questionnaire and Snore App", "STOP-Bang and phone-microphone snoring detection, no custom hardware", "Not selected: no physiological measurement; STOP-Bang alone ≈ 43% specificity; does not use hardware skills. Its questionnaire was kept inside C1."],
  ], [22, 40, 38]),
  caption("Table", "Concepts considered in Assignment 2"),
  H2("4.2  Decision matrix result"),
  table(["Criterion (ref. R#)", "Weight %", "C1 Finger Logger", "C2 Chest Monitor", "C3 Smartphone App"], [
    ["Clinical validity (R4, R7)", "25", "5", "3", "2"],
    ["Technical feasibility by Week 13", "20", "5", "2", "4"],
    ["Can be validated with available data (R4–R7)", "15", "5", "2", "3"],
    ["Comfort; sleep not disturbed (R8)", "15", "3", "3", "5"],
    ["Cost (R10)", "10", "5", "4", "5"],
    ["Privacy and safety (R11, R12)", "10", "4", "2", "3"],
    ["Uses hardware, firmware and software skills", "5", "5", "4", "1"],
    ["**Weighted total (out of 5)**", "100", "**4.60**", "2.70", "3.35"],
  ], [40, 12, 16, 16, 16], { shadeLast: true }),
  caption("Table", "Final decision matrix from Assignment 2 (scores 1–5; unchanged)"),
  P("Table 6 summarises the three concepts and Table 7 the weighted decision matrix; both are unchanged from Assignment 2. The ranking was also robust: moving the 20% feasibility weight to comfort gives C1 4.20, C3 3.55 and C2 2.90."),
  H2("4.3  Changes to the selected concept since Week 8"),
  P("The architecture did not change. The building phase confirmed the choice: the critical function, detecting desaturations from a low-cost PPG sensor, worked in the breath-hold tests and the real night. Changes were refinements:"),
  B("**Firmware:** a third known Wi-Fi network was added (home router, phone hotspot and a second router), selected by best signal strength."),
  B("**Breath-hold test:** new instruction (exhale, then hold), unclipped SpO₂ for the drop and a motion filter (Section 2.2)."),
  B("**Report:** the combined verdict card moved to the top of the report; the doctor printout was fixed (print-only sections did not print) and shortened from three pages to two; the event CSV explains when a night has no events; a 17-question FAQ page is linked from the report."),
  B("**Android app 1.1:** downloaded files (event CSV) open directly or with a prompt to use a spreadsheet app."),
  B("**AI chat assistant:** considered and not added, for the privacy reasons given in Assignment 2 (Section 8); the fixed FAQ is used instead."),
  B("**Finger clip:** the 3D-printed clip planned for Week 11 was not made; the soft hook-and-loop strap was kept."),
);

// ---------------- 5 DETAILED DESIGN ----------------
add(
  H1("5  Detailed Design"),
  P("This section contains the information needed to rebuild the product. The full source code is in the repository (Appendix B)."),
  H2("5.1  System architecture"),
  P("Figure 1 shows the whole product. Samples flow from the finger to the ESP32 over I²C, are buffered in RAM and uploaded over Wi-Fi to a server on the user's own laptop, which stores them, analyses them and serves the user interface. No data goes to a cloud service. Table 8 lists the blocks and their owners."),
  ...figure("fig1_arch.png", 640, "System block diagram: hardware, firmware and user-software layers, interfaces I1–I4 and the discipline that owns each block"),
  table(["Sub-system / block", "Function", "Inputs → Outputs", "Owner (discipline)"], [
    ["Finger sensor (MAX30102 on strap)", "Illuminate the fingertip and digitise returning light", "Finger tissue → 18-bit red and IR values in the sensor FIFO", "EE role (Özge Güher) with BME (Fardosa Mohamed Ahmed)"],
    ["ESP32 board and power", "Host the firmware; supply 3.3 V to the sensor; Wi-Fi radio", "USB 5 V → 3.3 V rail; I²C master", "EE role (Özge Güher)"],
    ["Sensor task (core 1)", "Read the FIFO every 38 ms and time-stamp samples", "I²C data → ring buffer of (time, red, IR)", "CE (Özge Güher)"],
    ["Upload task (core 0)", "Connect to the best known network, upload batches, recover from errors", "Ring buffer → HTTP POST JSON batches", "CE (Özge Güher)"],
    ["Server: storage and API", "Authenticate devices and users, store samples, serve pages and JSON API", "Batches → SQLite rows; HTTP requests → JSON", "CE (Anıl Aydeniz)"],
    ["Signal processing", "Live quality and vitals; overnight SpO₂, heart rate, cleaning, baseline, events, ODI", "Raw samples → per-second series, events, summary", "CE (Özge Güher) with BME"],
    ["Risk assessment", "Combine ODI category with STOP-Bang and blood pressure", "ODI3, answers, profile → low / attention / important", "BME (Fardosa Mohamed Ahmed) with CE (Anıl Aydeniz)"],
    ["Web / Android interface", "Setup, recording, report, trends, questionnaire, breath-hold test, data control", "JSON → screens, printout, CSV/JSON export", "CE: web pages (Roni Akın), Android app (Eslemnur Ceylan)"],
    ["Validation tools", "Generate synthetic nights; evaluate on UCDDB", "Known events / PSG SpO₂ → error, sensitivity, specificity", "CE (Özge Güher), BME"],
  ], [20, 28, 30, 22]),
  caption("Table", "Sub-systems, functions, data flow and owners"),

  H2("5.2  Hardware design"),
  P("The hardware is deliberately simple: two commercial modules joined by four wires (Figure 2). The design work lies in the choice of components, sensor settings and the power and optical calculations below. Table 9 justifies each component against the requirements."),
  ...figure("fig2_wiring.png", 520, "Wiring of the MAX30102 module to the ESP32 DevKit V1 (I²C at 3.3 V; INT not used because the FIFO is polled)"),
  table(["Component", "Part number", "Key specification", "Why chosen (ref. R#)"], [
    ["Microcontroller", "ESP32 DevKit V1 (ESP-WROOM-32) [18]", "Dual-core 240 MHz, ≈ 320 KiB data RAM, 2.4 GHz 802.11 b/g/n, I²C", "Two cores separate sampling from Wi-Fi (R2, R3); RAM holds a 5-minute buffer (R2); built-in Wi-Fi avoids a separate radio (R10)"],
    ["PPG sensor", "MAX30102 module [6]", "Red 660 nm and IR 880 nm LEDs, 18-bit ADC, sample rate up to 3,200 Hz, on-chip averaging and FIFO, I²C", "Delivers the raw red and IR signals needed for SpO₂ (R3–R5); low cost (R10)"],
    ["Power", "5 V USB adapter or laptop port + USB cable", "5 V, ≥ 500 mA; on-board 3.3 V regulator", "No battery or charger on the body (safety, H4); unlimited run time for a whole night (R1)"],
    ["Finger attachment", "Soft hook-and-loop strap", "Adjustable, no adhesive", "Comfort for 8 h and fewer motion artifacts (R1, R6, H3)"],
    ["Cable", "Dupont jumpers + ≈ 1.5 m four-core lead", "Light and flexible", "Lets the user turn over without pulling the sensor (R1)"],
  ], [16, 22, 30, 32]),
  caption("Table", "Component selection"),
  P("**Sensor configuration.** The firmware calls *setup(60, 4, 2, 100, 411, 16384)*: LED amplitude code 60 (≈ 12 mA), averaging of 4 samples, red + IR mode, 100 samples/s, 411 µs pulse width (18-bit resolution) and an ADC full scale of 16,384 nA. With a finger in place the IR signal reads about 50,000–54,000 counts; without a finger, surface reflection gives about 10,000–12,000. The finger-detection threshold was therefore set at 30,000 counts."),
  P("**Key design calculations.**"),
  P("*Sampling rate (R3).* With 100 Hz and an average of 4 the nominal rate is 25 samples/s; reading every 38 ms gives:"),
  eq([sub("f", "s"), MR("="), frac([MR("1")], [MR("0.038 s")]), MR("≈26.3 samples/s ≥25")], 5),
  P("*Ring buffer (R2).* Each sample holds three 32-bit values (time, red, IR), 12 bytes. For 5 minutes:"),
  eq([MR("26×300=7800 samples;  7800×12 B=93600 B≈91 KiB")], 6),
  P("This fits in the ESP32's ≈ 320 KiB of data RAM with room for the Wi-Fi stack. The firmware constant is CAPACITY = 26 × 60 × 5 = 7,800."),
  P("*Network load.* Uploads are batches of up to 260 samples (10 s). At about 30 bytes of JSON per sample, an 8-hour night (≈ 750,000 samples) is about 22 MB, or about 6 kbit/s, less than 0.1% of a 2.4 GHz Wi-Fi link."),
  P("*Optical exposure and LED current (H5).* Pulses of 411 µs at 100 Hz give a duty cycle of 4.1%, so the average current per LED is:"),
  eq([sub("I", "avg"), MR("=12 mA×100 Hz×411 µs≈0.49 mA")], 7),
  P("This is far too little to warm the fingertip; the light is visible red and near-infrared only."),
  P("*Power budget.* The ESP32 with Wi-Fi active draws roughly 100–250 mA at 5 V. At the upper value an 8-hour night uses 8 h × 0.25 A = 2 Ah, which a USB adapter supplies without limit and a common 10,000 mAh power bank covers for several nights."),
  H3("Mechanical design / enclosure"),
  P("The prototype has no rigid enclosure. The ESP32 board lies beside the bed and the sensor module is held on the pad of a non-dominant finger by a soft hook-and-loop strap, with the cable routed along the hand to the wrist. There is no exposed voltage above 5 V, and the sensor touches the skin only through its optical window."),

  H2("5.3  Embedded firmware design"),
  P("The firmware (*firmware/wifi_logger/wifi_logger.ino*, C++ with the Arduino ESP32 core and the SparkFun MAX3010x library) runs two FreeRTOS tasks pinned to separate cores so that slow Wi-Fi operations never delay sampling (Figure 3)."),
  ...figure("fig3_flow.png", 600, "Firmware flowchart: sensor task on core 1 and upload task on core 0 sharing a ring buffer"),
  B("**Sensor task (core 1):** every 38 ms reads the next red and IR values from the sensor FIFO, adds a millisecond timestamp (from NTP-synchronised time) and writes them to the ring buffer. When the buffer is full the oldest sample is overwritten, so a long outage loses only the oldest data."),
  B("**Upload task (core 0):** scans for the known networks and joins the one with the best RSSI; sends up to 260 buffered samples as one HTTP POST with a device-key header; advances the read pointer only after an HTTP 200 reply; on failure retries, and after 60 s without success reconnects Wi-Fi **without restarting**, so the RAM buffer is kept."),
  B("**Watchdog:** a 30-second task watchdog restarts the board if a task hangs."),
  B("**Server discovery:** each known network has its own server address; mDNS (*Ozge-MacBook-Pro.local*) is used where available. Network names and passwords are kept in *secrets.h*, which is excluded from the repository (a template *secrets.example.h* is provided)."),
  B("**Status:** every 10 s the board prints buffer level, network and upload status to the serial port for debugging."),
  P("**Data format sent to the application:** a JSON object with the device identifier and an array of samples, each [epoch milliseconds, red, IR] (Section 5.5)."),

  H2("5.4  User application design"),
  P("**Platform and stack.** The application is a web application served by a Python FastAPI server with an SQLite database on the user's laptop, and a static HTML/CSS/JavaScript front end. It runs in any browser on the same Wi-Fi network and in a small Android app (Java, full-screen WebView) that finds the laptop on the network by itself. The choice keeps all data on a computer the user already owns (R10, R11), needs no app-store distribution, and lets the same Python analysis code run on device recordings and on the UCDDB validation data."),
  P("**Software architecture.** The back end has five modules:"),
  B("*main.py*: HTTP routes, authentication with an HTTP-only session cookie (\"oturum\"), device-key check for uploads, live and recording endpoints, report, CSV and JSON export, account deletion."),
  B("*db.py*: SQLite schema and queries; tables *users, sessions, samples, recordings, breath_tests*; WAL mode for concurrent reads during recording."),
  B("*ppg.py*: live signal quality (no finger, settling, moving, good), heart rate and SpO₂ for the live card."),
  B("*report.py*: the overnight pipeline (Section 5.4.1)."),
  B("*screening.py*: STOP-Bang scoring, BMI and the combined risk category."),
  H3("5.4.1  Overnight analysis pipeline"),
  N("**Per-second SpO₂, heart rate and perfusion index** from 4-s windows in every segment where a finger is present and samples arrive without gaps > 1 s (segments < 10 s are dropped).", "pipe"),
  N("**Cleaning:** values outside 50–105% are rejected; seconds with a perfusion index above 4× or below 0.2× the night median, or with a jump of more than 4 points per second, are marked invalid together with 2 s on each side; valid stretches shorter than 10 s between invalid seconds are also removed. Values are clipped at 100.", "pipe"),
  N("**Smoothing and baseline:** a 5-s median, then the 90th percentile of the previous 120 s as the personal baseline.", "pipe"),
  N("**Events:** runs of ≥ 10 s at or below baseline − 3 points; for each the nadir and the drop are stored.", "pipe"),
  N("**Scores:** valid hours, valid %, ODI3, ODI4, mean and lowest SpO₂, largest and median drop, time below 90%, mean heart rate; warnings if fewer than 4 valid hours or less than 70% valid.", "pipe"),
  N("**Risk:** ODI3 bands < 5 normal, 5–15 mild, 15–30 moderate, ≥ 30 severe; combined with STOP-Bang: **important** if ODI3 ≥ 10 or moderate/severe or (mild and STOP-Bang high); **attention** if mild or STOP-Bang high; otherwise **low**.", "pipe"),
  H3("5.4.2  Main screens and user workflow"),
  P("The user signs up and gives explicit KVKK consent, fills in a profile (age, sex, height, weight, neck circumference) and the four STOP questions. At bedtime the **home screen** (Figure 4a) shows whether the sensor is connected and the live signal quality; recording starts after 30 s of good signal and the screen switches to a dark night mode. In the morning the **report** (Figure 4b, c) opens with the combined verdict, a short plain-language summary, numbered next steps, the SpO₂ and heart-rate charts, the list of events with a CSV download, notes and morning blood pressure, links to the relevant FAQ answers, and a two-page printout for a doctor. Other screens are the 14-night trend, the guided **breath-hold test** (Figure 4d), the FAQ, the profile and the data page (export as JSON, delete a night or the whole account)."),
  ...figure("fig4_screens.png", 640, "Application screens on a phone (Turkish interface, real data from the team member's night of 6–7 December 2026)"),
  H3("5.4.3  Human factors"),
  B("Signal card with colour and text (\"Sinyal iyi\", \"Parmağını yerleştir\", \"Kıpırdama\") and a \"Not connecting?\" checklist."),
  B("No light or sound from the device; dark night mode with a dim clock; the laptop is kept awake while recording."),
  B("Report in plain Turkish; each number has a one-line explanation; A+ button enlarges text by 15%; day and night themes."),
  B("Calm wording reviewed by the BME member; the \"not a diagnosis\" statement and doctor advice on every report (R12)."),
  H3("5.4.4  Security and privacy"),
  B("Data is stored only in the SQLite file on the user's laptop; no cloud service and no third-party analytics."),
  B("Passwords are stored as salted PBKDF2-HMAC-SHA256 hashes (200,000 iterations); sessions use random tokens in HTTP-only, SameSite cookies with expiry."),
  B("Uploads require a device key; each device's samples are linked only to its owner's recordings."),
  B("Explicit consent at sign-up; JSON export of all personal data; deletion of a night or the whole account removes the user, recordings, breath tests and raw samples."),
  B("Secrets (Wi-Fi passwords, database, signing keys) are excluded from the public code by *.gitignore*."),

  H2("5.5  Interfaces and communication"),
  P("Table 10 lists every interface with its protocol, message format, data rate and error handling."),
  table(["Interface", "From → to", "Protocol and message", "Rate / size", "Error handling"], [
    ["I1", "MAX30102 → ESP32", "I²C, 400 kHz; SDA GPIO 21, SCL GPIO 22; FIFO read of 18-bit red and IR", "≈ 26 samples/s", "Polling; if the sensor is not found at start, the firmware stops and prints a wiring hint on the serial port"],
    ["I2", "ESP32 → server", "Wi-Fi 2.4 GHz, HTTP POST /api/samples; header X-Cihaz-Anahtari (device key); body {\"device\": id, \"samples\": [[ms, red, ir], …]}", "≤ 260 samples per request (≈ 8 KB), about every 10 s; ≈ 6 kbit/s", "Read pointer advanced only on HTTP 200; retry; reconnect after 60 s without reboot; 5-min buffer"],
    ["I3", "Browser / app ↔ server", "HTTP + JSON API: /api/live, /api/recordings (start, stop, report, events.csv, bp, notes), /api/profile, /api/stopbang, /api/breath-tests, /api/account (export, delete)", "Live card polls about once per second", "401 → login page; error messages shown in the UI"],
    ["I4", "Laptop ↔ ESP32", "USB serial, 115,200 baud", "Setup only", "Flashing and status log"],
    ["I5", "Android app ↔ server", "Same as I3 inside a WebView; scans the local network for port 8003 at first start", "—", "Retry and manual address entry"],
  ], [9, 16, 37, 18, 20]),
  caption("Table", "Interfaces, protocols and message formats"),
);

// ---------------- 6 IMPLEMENTATION ----------------
add(
  H1("6  Implementation and Integration"),
  H2("6.1  Build process and tools"),
  P("The product was built bottom-up, testing each sub-system on its own before integration:"),
  N("**Hardware bring-up:** I²C scanner and pin-finder sketches (*firmware/i2c_scan*, *pin_finder*) confirmed the wiring; *raw_stream* and *sensor_test* streamed raw red and IR values over USB serial to check signal levels with and without a finger.", "build"),
  N("**SpO₂ prototype:** *spo2_test* and *tools/analyze.py* computed SpO₂ and heart rate offline from recorded CSV files (*data/ham_kayit_1.csv, ham_kayit_2.csv*).", "build"),
  N("**Wi-Fi logger and server:** the dual-core firmware with ring buffer was connected to the FastAPI server; first short recordings were made on 21–24 November 2026.", "build"),
  N("**Analysis and validation tools:** the overnight pipeline was tested on synthetic nights (*tools/sentetik_gece.py, dogrulama_sentetik.py*) and on UCDDB (*dogrulama_ucddb.py*) before any real night.", "build"),
  N("**Application:** accounts, consent, profile, STOP-Bang, report, trends, breath-hold test, FAQ and data control; then the Android WebView app.", "build"),
  N("**Integrated tests:** real night (6–7 December), server-outage and breath-hold tests (9 December), report and printout fixes, user-test materials (9 December).", "build"),
  P("**Tools:** Arduino CLI with the ESP32 core (board esp32:esp32:esp32) and the SparkFun MAX3010x library; Python 3 with FastAPI, Uvicorn, NumPy and SciPy; SQLite; HTML, CSS and JavaScript; Android Gradle (Java) for the app; Git and GitHub for version control; Playwright and a browser for screenshots and PDF rendering of reports."),
  H2("6.2  Prototype"),
  P("Figure 5 shows the completed prototype: the MAX30102 module (MH-ET LIVE board) connected with four jumper wires to the ESP32 DevKit V1 as in Figure 2, powered over a USB cable. When powered, the sensor's red LED and the ESP32 power LED are on. In use, the module is held on the finger with the soft strap. The application screenshots in Figure 4 show the integrated prototype working end to end with real data from a team member's night."),
  ...figure("fig5_photo.png", 640, "Photographs of the prototype: (a) MAX30102 sensor module, (b) assembled and powered prototype, (c) ESP32 board with the sensor wires"),
  H2("6.3  Problems encountered and solutions"),
  P("Table 11 lists the main problems, how their causes were found and what was changed."),
  table(["Problem", "Root cause (how found)", "Solution implemented", "Effect on requirements"], [
    ["Firmware restarted itself after 4 min without upload, erasing the buffer", "Design review of the reconnect logic before the outage test", "Reconnect Wi-Fi without reboot; keep a 30 s watchdog only for real hangs", "R2: outage of 271 s now loses 0 samples"],
    ["Synthetic nights showed false deep minima (as low as 50%) on 9 of 12 nights", "Single \"valid\" seconds between rejected seconds were spread by the 5-s median (found by comparing with the known minimum)", "Reject 2 s around every invalid second; drop valid runs < 10 s; lead the report with the drop from baseline", "R6 met; R4 error 3.9%"],
    ["Recording stopped arriving while the laptop was in a café", "The laptop auto-joined a public Wi-Fi network different from the ESP32's network (seen in server and serial logs)", "Three known networks for the ESP32; setup guide: keep laptop and sensor on the same network, turn off auto-join for public networks", "R1, R2 (user error reduced)"],
    ["ESP32 did not connect to the phone hotspot", "Hotspot on 5 GHz only; ESP32 supports 2.4 GHz", "Setup guide and connection checklist: enable \"maximize compatibility\"", "R8"],
    ["Breath-holds after a deep breath gave only 0.6–0.7 points", "Physiology: full lungs delay desaturation; SpO₂ values above 100 were clipped, hiding part of the drop", "Instruction changed to \"breathe out normally, then hold\"; drop computed from unclipped values", "R5: 4 of the next 4 trials detected; later 2 failed (Section 7.3.3)"],
    ["One breath-hold reported a 15.5-point drop", "8-s dip from 102 to 88 and back within 2 s: motion artifact (seen on the test chart)", "Motion filter: remove jumps ≥ 4 points/s and gaps > 2.5 s (± 3 s); result null if > 40% removed; test re-scored to 8.0", "R5 (more reliable result), R6"],
    ["Doctor printout missed the technical section and morning note", "CSS rule for print-only elements was overridden by a later rule (found by print preview)", "Fixed rule precedence; printout reduced from 3 to 2 pages; repeated sentence removed", "R12 (statement and technical note now printed)"],
    ["Event CSV looked empty to the user", "The night had 0 events; file had only a header", "CSV contains an explanatory line; download button hidden when there are no events", "R9"],
  ], [22, 26, 30, 22]),
  caption("Table", "Problems encountered during building and testing, and the solutions"),
);

// ---------------- 7 TESTING ----------------
add(
  H1("7  Testing and Verification"),
  H2("7.1  Test set-up and equipment"),
  B("**Device under test:** ESP32 DevKit V1 + MAX30102 module on a soft strap, firmware wifi_logger (Section 5.3), powered from a laptop USB port or a 5 V adapter."),
  B("**Server:** MacBook Pro running the FastAPI server on port 8003 (Python 3, SQLite); kept awake with *caffeinate* during recordings."),
  B("**Network:** home router and a phone hotspot with 2.4 GHz compatibility enabled."),
  B("**Phone:** Realme 10 (Android) with the team's app version 1.1, and a desktop browser."),
  B("**Data and tools:** UCDDB (25 PSG recordings, PhysioNet) [9]; synthetic-night generator; database timestamp analysis scripts; serial log reader."),
  B("**Subjects:** one team member, seated for breath-hold tests and in bed at home for the overnight recording, after reading the safety notes on the test screen. No volunteers or patients were tested."),
  B("**Recording of data:** every sample with a millisecond timestamp in SQLite; reports and breath tests stored as JSON; console logs of the server and ESP32."),
  P("No reference pulse oximeter was used; Section 3.1 explains why the screening is based on relative drops."),
  H2("7.2  Test plan and results"),
  table(["Test", "Req.", "Procedure (short)", "Target", "Measured result", "Trials", "Pass / Fail"], [
    ["T1", "R1", "Overnight recording by a team member at home", "≥ 6 h; ≥ 80% valid", "4.85 h; 99.5% valid (4.83 h)", "1 night", "**F** (duration) / P (validity)"],
    ["T2", "R2", "Stop the server while the ESP32 keeps sampling; count samples before, during and after", "0 lost for ≤ 5 min", "271 s: 0 lost (7,167 received, ≈ 7,129 expected). 361 s: 75.8 s lost at start (beyond 5 min, as designed). Real night: 0 gaps > 43 ms. Wi-Fi-off and hang tests not yet run", "2 + 1 night", "**P** (server outage); Wi-Fi-off pending"],
    ["T3", "R3", "Timestamp analysis of the real night", "≥ 25 samples/s", "461,728 samples in 17,456 s = 26.45 /s; median interval 36 ms, max 43 ms", "1 (4.85 h)", "**P**"],
    ["T4", "R4", "12 synthetic 8-h nights, known ODI 3/12/18/35", "Error ≤ 10%", "Mean abs. error 3.9%; max 6.7%; 12/12 categories correct", "12", "**P**"],
    ["T5", "R5", "Guided breath-hold (20 s baseline, ≤ 30 s hold, 40 s recovery)", "≥ 3 points in ≥ 80%", "5 of 9 recorded attempts (56%); 4 of 6 with exhale-then-hold (67%)", "9", "**F**"],
    ["T6", "R6", "Synthetic nights with motion every 5 min; compare lowest SpO₂", "No minimum < 80% from artifact", "0 of 12 nights below the true minimum; real night min 92% with no events", "12 + 1", "**P**"],
    ["T7", "R7", "Algorithm on SpO₂ of 25 UCDDB PSG nights, ODI3 vs AHI", "Se ≥ 85%, Sp ≥ 60%", "ODI3 ≥ 10, leave-one-out: Se 86% (12/14), Sp 82% (9/11); ρ = 0.87", "25", "**P**"],
    ["T8", "R8", "Volunteers set up the device; time and SUS", "≤ 5 min; SUS ≥ 70", "Not yet run – awaiting instructor approval", "0 / 8", "Open"],
    ["T9", "R9", "Volunteers read sample reports A/B/C and answer questions", "≥ 80% correct", "Not yet run – awaiting instructor approval", "0 / 8", "Open"],
    ["T10", "R10", "Bill of materials from receipts", "≤ ₺1,500", "≈ ₺740 from approximate retail prices; no receipts kept", "—", "P (estimate)"],
    ["T11", "R11", "Sign-up with consent, export, account deletion, database check", "All work; no data left", "Consent required; export complete; deletion removed user, recordings and raw samples", "1", "**P**"],
    ["T12", "R12", "Inspection of every report screen and printout", "100%", "Statement on home page, report, doctor printout, FAQ and sample reports", "All screens", "**P**"],
  ], [6, 6, 24, 13, 31, 9, 11]),
  caption("Table", "Test plan and measured results"),
  P("*Failures and open items are reported as measured; they are discussed in Section 7.3.*", { run: { size: 19 } }),
  H2("7.3  Results and discussion"),
  H3("7.3.1  Overnight recording (T1, T3, T6)"),
  P("Figure 6 shows the night of 6–7 December 2026 recorded by a team member at home. The recording ran from 21:22 to 02:13 (4.85 h). The sensor stayed on the finger throughout: 99.5% of seconds were valid after cleaning, mean SpO₂ was 98.3%, the lowest smoothed value 92.0%, mean heart rate 76 beats/min, time below 90% zero and **no desaturation events (ODI3 = 0)**. This is the expected result for a healthy young adult and shows that the cleaning step does not invent events from a night of ordinary movement. Only 0.1% of the per-second values were above 100 before clipping, and analysis without clipping also gave zero events."),
  ...figure("fig6_night.png", 640, "Real night recorded with the prototype, 6–7 December 2026: SpO₂ with personal baseline (top) and heart rate (bottom)"),
  P("The **duration target was not met**: the recording was stopped from the laptop at 02:13, after 4.85 h, so R1 is failed for this night. The failure is in the procedure, not the device: no samples were lost and the battery-free design has no run-time limit. The 99.5% validity is well above the 80% target. Two heart-rate features are artifacts that the report should not be read for: a dip to about 43 beats/min in the first minutes while the strap was being adjusted, and a rise to about 113 at the end when the user woke up and moved. The sampling analysis of the same night (T3) found 461,728 samples in 17,456 s, **26.45 samples per second**, with a median interval of 36 ms, a 99th percentile of 42 ms and a maximum of 43 ms: not a single gap in almost five hours of real use over Wi-Fi."),
  P("**Still to do for R1:** two to three complete nights of ≥ 6 h, ideally by more than one team member."),
  table(["Night", "Duration", "Valid", "ODI3", "Mean SpO₂", "Lowest", "Mean HR", "Note"], [
    ["6–7 Dec 2026", "4.85 h", "4.83 h (99.5%)", "0", "98.3%", "92.0%", "76", "Stopped by user at 02:13; < 6 h"],
  ], [16, 10, 15, 8, 12, 10, 10, 19]),
  caption("Table", "Overnight recordings with the prototype"),
  H3("7.3.2  Network outage (T2)"),
  P("On 9 December 2026 the ESP32 was streaming over the phone hotspot while the server on the laptop was stopped and restarted. The samples stored in the database around each outage (± 60 s) were then analysed by timestamp. Table 14 gives the results."),
  table(["Test", "Outage", "Samples recovered from the outage period", "Gaps", "Result"], [
    ["1", "271 s", "7,167 (≈ 7,129 expected at 26.3 /s)", "None; longest interval 43 ms (median 36 ms)", "**No loss**"],
    ["2", "361 s", "7,594 (≈ 287 s of data)", "One gap of 75.8 s at the start of the outage", "Buffer (7,800 samples ≈ 5 min) full; oldest samples overwritten, as designed"],
  ], [8, 10, 32, 28, 22]),
  caption("Table", "Server-outage tests, 9 December 2026"),
  P("An outage shorter than the buffer loses nothing; a longer one loses only the oldest part beyond the buffer capacity, exactly as calculated (361 s − 287 s ≈ 74 s, against 75.8 s measured). The firmware did not restart during either outage, which confirms the reconnect-without-reboot fix. R2 is met for server outages. **Still to do:** switch the Wi-Fi network off for 1–5 min, and inject a firmware hang to measure watchdog recovery (target ≤ 60 s)."),
  H3("7.3.3  Breath-hold test (T5)"),
  P("A team member, seated and after reading the safety notes, followed the guided test: 20 s of baseline, a hold of at most 30 s, then 40 s of normal breathing. The drop is the baseline minus the lowest value during the hold and recovery. All recorded attempts are reported in Table 15 and Figure 7, including the failures; attempt 4 was deleted by the user before its values were noted and is not counted. Attempts 2 and 3 were later deleted from the app as well, but their values had been recorded."),
  table(["#", "Date and time", "Hold", "Baseline → lowest", "Drop (points)", "≥ 3?", "Method"], [
    ["1", "3 Dec 22:54", "30 s", "100 → 96.2", "3.8", "Yes", "Not recorded"],
    ["2", "9 Dec 16:28", "18 s", "100 → 99.4", "0.6", "No", "Hold after a deep breath"],
    ["3", "9 Dec 16:44", "30 s", "100 → 99.3", "0.7", "No", "Hold after a deep breath"],
    ["4", "9 Dec", "—", "—", "—", "—", "Deleted, no values (not counted)"],
    ["5", "9 Dec 16:50", "21 s", "100.5 → 97.5", "3.0", "Yes", "Exhale normally, then hold"],
    ["6", "9 Dec 16:56", "22 s", "100.9 → 94.7", "6.2", "Yes", "Exhale normally, then hold"],
    ["7", "9 Dec 16:57", "20 s", "99.9 → 93.9", "6.0", "Yes", "Exhale normally, then hold"],
    ["8", "9 Dec 17:01", "26 s", "103.4 → 95.4", "8.0*", "Yes", "Exhale normally, then hold"],
    ["9", "9 Dec 23:47", "26 s", "100.8 → 99.7", "1.1", "No", "Revised instruction"],
    ["10", "9 Dec 23:49", "30 s", "100.2 → 98.2", "2.0", "No", "Revised instruction"],
    ["**Total**", "", "", "", "", "**5 / 9 (56%)**", "Revised instruction: 4 / 6 (67%)"],
  ], [8, 16, 8, 18, 12, 14, 24], { shadeLast: true }),
  caption("Table", "All breath-hold attempts (*attempt 8 after the motion filter; raw value 15.5)"),
  ...figure("fig7_breath.png", 620, "Drop from baseline in every breath-hold attempt, with the 3-point detection threshold"),
  P("**R5 is not met:** 5 of 9 attempts (56%) against a target of 80%. The results have a clear physiological pattern. Holds after a deep breath gave almost no drop, because a full lung is a large oxygen store. With the revised instruction the first four attempts all passed (3.0–8.0 points), but two late-evening attempts failed (1.1 and 2.0 points). Figure 8 compares a detected and an undetected attempt: in test 6 the minimum came about 13 s *after* breathing resumed, which is the circulation delay from lung to finger, while test 9 shows only a shallow dip. Possible causes of the failures are a smaller exhalation before the hold, warm well-perfused fingers or the subject's high baseline (every baseline read close to or above 100, the top of the range of Equation 2). Attempt 8 also had a suspiciously high baseline (103.4) and is the least reliable result."),
  ...figure("fig8_breath_series.png", 620, "SpO₂ during a detected (test 6) and an undetected (test 9) breath-hold; values not clipped at 100"),
  P("The test shows that the sensor and pipeline can follow a real desaturation of 3–8 points with the expected delay, but that a voluntary breath-hold by a healthy young adult is not a reliable stimulus. **Still to do:** at least three more attempts with the exhale method, ideally by another team member."),
  H3("7.3.4  Event counting on known data and agreement with PSG (T4, T6, T7)"),
  P("These tests were completed before Assignment 2 and are summarised here for completeness. On 12 synthetic 8-hour nights with known event rates and a 5-second movement artifact every 20 minutes, the full pipeline from raw red and IR samples found the true ODI with a mean absolute error of 3.9% and a largest error of 6.7%, with all 12 severity categories correct (Table 16). The small, consistent underestimate comes from events that overlap an artifact and are cut below 10 s."),
  table(["True ODI (events/h)", "Found ODI (3 nights)", "Largest error", "Risk category"], [
    ["3", "2.8, 2.8, 2.9", "−6.7%", "Normal, 3/3 correct"], ["12", "11.6, 11.8, 11.7", "−3.3%", "Mild, 3/3 correct"],
    ["18", "17.4, 17.6, 17.3", "−3.9%", "Moderate, 3/3 correct"], ["35", "33.5, 33.4, 33.4", "−4.6%", "Severe, 3/3 correct"],
  ], [22, 30, 18, 30]),
  caption("Table", "Synthetic-night results (T4)"),
  P("On 25 UCDDB polysomnography nights (Figure 9), stages 2–5 of the algorithm were applied unchanged to the hospital oximeter's SpO₂ channel. ODI3 followed the clinical AHI closely (Spearman ρ = 0.87) but read on average 6.1 events/h lower (SD 6.9), as expected from the definitions (Section 3.1)."),
  ...figure("fig9_ucddb.png", 560, "ODI3 from our algorithm against the clinical AHI for 25 UCDDB nights (reproduced from Assignment 2)"),
  table(["Measure", "Result"], [
    ["Spearman correlation of ODI3 with AHI", "0.87"], ["ODI3 − AHI", "mean −6.1, SD 6.9 events/h"],
    ["Cut-off ODI3 ≥ 15 for AHI ≥ 15", "Sensitivity 79% (11/14), specificity 91% (10/11)"],
    ["Cut-off ODI3 ≥ 10, chosen on all 25 nights", "Sensitivity 93% (13/14), specificity 82% (9/11)"],
    ["Leave-one-out (cut-off chosen on 24, tested on the 25th)", "Sensitivity 86% (12/14; 95% CI 60–96%), specificity 82% (9/11; 95% CI 52–95%)"],
    ["Same severity category (bands 5/15/30)", "16 of 25"],
  ], [45, 55]),
  caption("Table", "Agreement with clinical scoring on UCDDB (T7)"),
  P("R7 is met at the adopted cut-off ODI3 ≥ 10. The confidence intervals are wide because there are only 25 nights. The UCDDB test does not cover the PPG-to-SpO₂ stage, which is covered by T1 and T5. **Sources of error and uncertainty** across all tests: the uncalibrated SpO₂ curve (absolute values, not drops), a single subject for the real-world tests, motion during the breath-hold test, and the small PSG sample."),
  H2("7.4  User or stakeholder evaluation"),
  P("A summative usability and comprehension test (R8, R9) has been designed but **not yet run**, because activities with human participants need instructor approval first. Materials prepared on 9 December 2026 (in *docs/kullanici_testi/*):"),
  B("A 5-page form: moderator guide with an answer key; consent, demographics and timed setup task; report comprehension questions; the Turkish SUS [19] and two open questions."),
  B("Three sample reports (A: low, ODI 2.0; B: attention, ODI 7.1; C: important, ODI 23.6) generated from synthetic nights in separate demo accounts, shown as they appear on a phone."),
  B("A scoring workbook that computes SUS, setup time and the share of correct answers, with the R8/R9 targets."),
  P("**Planned protocol:** at least 8 volunteers (students), each sets up the device from the illustrated guide while timed, completes SUS, then reads one sample report and states the risk category, the next step and whether the report is a diagnosis. Volunteers are younger and more technology-literate than the target users; this limitation will be reported."),
  P("No results are available at the time of submission; R8 and R9 therefore remain unverified."),
  H2("7.5  Traceability: from need to proof"),
  P("Table 18 closes the loop from each Assignment 1 success criterion to its test evidence."),
  table(["Success criterion (A1)", "Requirement(s) (A2)", "Test(s)", "Met?", "Evidence"], [
    ["C1 Reliable overnight recording", "R1, R2, R3", "T1, T2, T3", "Partly", "Tables 13–14, Figure 6: no data lost, 99.5% valid, 26.45 samples/s; only 4.85 h recorded"],
    ["C2 Correct detection of desaturation events", "R4, R5, R6", "T4, T5, T6", "Partly", "Tables 15–16, Figures 7–8: synthetic error 3.9%, no false minima; breath-hold 56%"],
    ["C3 Agreement with clinical scoring", "R7", "T7", "Yes", "Table 17, Figure 9: Se 86%, Sp 82% (leave-one-out)"],
    ["C4 Usable by a non-expert at home", "R8, R9", "T8, T9", "Not yet tested", "Section 7.4: materials ready; awaiting approval"],
    ["C5 Low cost", "R10", "T10", "Yes (estimate)", "Table 21: ≈ ₺740 (approximate retail prices, no receipts)"],
    ["C6 Privacy and honesty", "R11, R12", "T11, T12", "Yes", "Table 12 (T11, T12); Sections 5.4.4 and 8"],
  ], [24, 14, 12, 12, 38]),
  caption("Table", "Traceability from Assignment 1 success criteria to test evidence"),
);

// ---------------- 8 SAFETY ----------------
add(
  H1("8  Safety, Ethics and Sustainability"),
  P("The hazard analysis from Assignment 2, Section 4, is updated in Table 19 with what was built and tested; Table 20 covers electrical safety, privacy, ethics and sustainability."),
  table(["Hazard", "Cause", "Severity", "Control implemented in the final product", "Verified by"], [
    ["H1 False reassurance (missed OSA)", "Artifacts hide desaturations; low ODI makes the user skip a doctor", "H", "Report shows valid time and warns when < 4 h; advice to see a doctor whenever symptoms are present; STOP-Bang as an independent signal", "T1, T12; inspection"],
    ["H2 False alarm", "Motion artifacts create false drops", "M", "Perfusion-index, jump and finger checks; ± 2 s rejection; short runs removed; category \"attention\", not \"disease\"", "T6 (0/12 false minima); real night 0 events"],
    ["H3 Pressure injury or skin irritation", "Tight clip or tape for 8 h", "M", "Soft hook-and-loop strap, no adhesive; instruction to stop if painful; alcohol-wipe cleaning between users", "Inspection"],
    ["H4 Electrical hazard", "Faulty power supply", "L", "5 V USB from a certified adapter or laptop; 3.3 V at the finger; no mains, battery or charger on the body", "Inspection"],
    ["H5 Optical or thermal hazard", "LED light or heat on the fingertip", "L", "12 mA pulses at 4.1% duty → ≈ 0.5 mA average per LED (Equation 7)", "Calculation; inspection"],
    ["H6 Health-data breach", "Another person on the network reads someone's nights", "H", "Per-user login, hashed passwords, HTTP-only session cookie, device key, local storage only, export and deletion", "T11"],
    ["H7 Breath-hold discomfort or fainting", "Holding the breath too long", "M", "Seated only; maximum 30 s with countdown; \"I breathed\" button; exclusion list (heart or lung disease, pregnancy, fainting); checkbox before start", "Inspection of the test screen; 10 attempts without incident"],
  ], [18, 20, 8, 38, 16]),
  caption("Table", "Updated hazard analysis"),
  table(["Aspect", "Measures in the final product"], [
    ["Electrical / user safety", "Supply 5 V USB, 3.3 V at the sensor; no battery or charger; no conductive skin contact; instructions to use a certified adapter and to remove the sensor if it is uncomfortable."],
    ["Data privacy and security", "Collected: account e-mail and name, profile (age, sex, height, weight, neck), questionnaire answers, raw PPG samples, nightly reports, breath tests, optional notes and blood pressure. Stored only in an SQLite file on the user's laptop; protected by login, hashed passwords and device key; exported as JSON; deleted per night or entirely with the account. Sample accounts used for the user test will be deleted after the test."],
    ["Ethical considerations", "Only team members recorded themselves, with instructor agreement. Volunteer tests need instructor approval and informed consent; data will be kept under participant codes and deleted after the course; no volunteer has been tested yet. Every screen and printout states that the product does not diagnose; the report advises seeing a doctor whenever symptoms are present. AI chat assistant not included to avoid sending health data to a third party and to avoid unverified medical statements."],
    ["Sustainability", "About 0.5–1.25 W during a night (≈ 4–10 Wh per night); reuses the user's laptop and phone; two standard modules joined by connectors, so either can be replaced or reused; no battery to dispose of. At end of life the boards and cable are electronic waste and must go to a WEEE collection point."],
  ], [22, 78]),
  caption("Table", "Safety, privacy, ethics and sustainability measures"),
);

// ---------------- 9 COST ----------------
add(
  H1("9  Cost Analysis"),
  P("Table 21 gives the bill of materials for one device. The parts were bought from local electronics retailers without keeping receipts, so the prices are approximate Turkish retail prices for the same parts (the values estimated in Assignment 2), not receipt amounts. This is a limitation of the evidence for R10; the margin to the ₺1,500 limit (about ₺760) is large enough that ordinary price differences do not change the result."),
  table(["#", "Item (part number)", "Qty", "Unit price", "Total", "Source of price"], [
    ["1", "ESP32 DevKit V1 (ESP-WROOM-32)", "1", "≈ ₺300", "≈ ₺300", "Approximate retail price, Dec 2026; no receipt"],
    ["2", "MAX30102 pulse-oximeter module", "1", "≈ ₺150", "≈ ₺150", "Approximate retail price, Dec 2026; no receipt"],
    ["3", "Jumper wires and ≈ 1.5 m cable", "1 set", "≈ ₺80", "≈ ₺80", "Approximate retail price, Dec 2026; no receipt"],
    ["4", "5 V USB adapter and USB cable", "1", "≈ ₺150", "≈ ₺150", "Approximate retail price, Dec 2026; no receipt"],
    ["5", "Hook-and-loop finger strap", "1", "≈ ₺60", "≈ ₺60", "Approximate retail price, Dec 2026; no receipt"],
    ["6", "Laptop or PC with Wi-Fi (server)", "1", "₺0", "₺0", "Already owned by the user"],
    ["7", "Software (Arduino CLI, Python, FastAPI, SQLite)", "—", "₺0", "₺0", "Open source"],
    ["", "**Final total**", "", "", "**≈ ₺740**", ""],
    ["", "Assignment 2 estimate", "", "", "₺740", ""],
    ["", "Difference and reason", "", "", "₺0", "No receipts were kept, so the final total uses the same approximate retail prices as the estimate"],
  ], [5, 33, 7, 11, 12, 32]),
  caption("Table", "Bill of materials for one prototype"),
  P("The total is about half the ₺1,500 limit of R10, because the user's own laptop serves as the computer. **Small-batch estimate:** for 100 units, bulk module prices (roughly 40–50% lower), a 3D-printed clip and a printed label would give a parts cost of about ₺450–550 per unit, excluding assembly labour and any regulatory costs; this is an estimate from typical bulk discounts, not a quotation."),
);

// ---------------- 10 PROJECT MANAGEMENT ----------------
add(
  H1("10  Project Management and Teamwork"),
  H2("10.1  Planned versus actual timeline"),
  P("Table 22 compares the plan from Assignments 1 and 2 with what happened."),
  table(["Week(s)", "Planned milestone (from A1 / A2)", "What actually happened", "Delay and reason"], [
    ["5", "Proposal submitted – Assignment 1", "Submitted 2 December 2026", "Submitted together with Assignment 2"],
    ["6–7", "Hardware bring-up, first SpO₂, Wi-Fi upload, UCDDB, synthetic generator", "Hardware, Wi-Fi logger and server working; first recordings 21–24 Nov; synthetic and UCDDB tools done", "None for the technical work"],
    ["8", "Analysis and concept selection – Assignment 2", "Submitted 2 December 2026, with R2–R4, R6, R7, R11, R12 already verified", "Submitted together with A1"],
    ["9–10", "Report algorithm, UCDDB evaluation, accounts, consent, firmware buffering and watchdog", "Done before A2; Android app; motion-artifact fix", "None"],
    ["11", "Integrated prototype; three full nights; finger-clip improvements", "One 4.85-h night (6–7 Dec); three known networks; clip not made", "Two nights and the clip outstanding (not completed in time)"],
    ["12", "Verification: breath-hold, outage, usability tests", "Outage and breath-hold tests 9 Dec; report and printout fixes; user-test materials ready", "Usability test waiting for approval"],
    ["13", "Final report, demonstration and presentation", "This report; repository on GitHub", "—"],
  ], [9, 31, 34, 26]),
  caption("Table", "Planned versus actual timeline"),
  H2("10.2  Individual contributions"),
  P("The final division of work differs from the plan in Assignment 1: the team leader took over the hardware, signal processing and validation in addition to the firmware and integration, while Roni Akın, Eslemnur Ceylan and Anıl Aydeniz built the web interface, the Android app and the server. In Table 23 each member describes their own contribution and the part they present in the defence; all members sign to agree with the table."),
  table(["Team member", "Discipline", "Specific contribution (design, build, test, report sections)", "Share %", "Signature"], [
    ["Özge Güher", "SE (CE and EE role)", "Team coordination and integration of all sub-systems; hardware assembly and wiring; ESP32 firmware (ring buffer, upload, watchdog, known networks); signal processing and overnight analysis; synthetic-night and UCDDB validation; overnight, outage and breath-hold tests; repository; most of the report. Presents: introduction, architecture, hardware and firmware, test results, conclusions", "36", ""],
    ["Eslemnur Ceylan", "SE (CE role)", "Android app (WebView, automatic server discovery, manual address entry, opening downloaded files); setup flow and user manual (Appendix A). Presents: mobile app and live demonstration of the user workflow", "16", ""],
    ["Roni Akın", "SE (CE role)", "Web interface: home and live signal card, morning report and charts, doctor printout, 14-night trend, breath-hold test and FAQ pages. Presents: user application and the morning report", "16", ""],
    ["Anıl Aydeniz", "SE (CE role)", "FastAPI server and JSON API, SQLite database, accounts and sessions, KVKK consent, data export and deletion. Presents: server, interfaces, data privacy and security", "16", ""],
    ["Fardosa Mohamed Ahmed", "BME", "OSA physiology, clinical thresholds, STOP-Bang wording, risk messages, cut-off review, validation and user-test protocol, safety and ethics. Presents: OSA background, clinical thresholds and validation, safety and ethics", "16", ""],
  ], [18, 12, 48, 9, 13]),
  caption("Table", "Individual contributions"),
  H2("10.3  Risk register outcome"),
  P("Table 24 shows which risks from Assignment 2 occurred and what was done."),
  table(["Risk (from Assignment 2)", "Did it occur?", "Action taken", "Lesson learned"], [
    ["R-1 Motion and loss of contact create false desaturations", "Yes, on synthetic data and in one breath-hold", "Wider rejection, short-run removal (Week 8); motion filter in the breath-hold test; real night had 0 false events", "Test the cleaning step with deliberately injected artifacts before collecting real data"],
    ["R-2 SpO₂ not calibrated", "Yes (by design)", "Screening on drops; \"approximate\" note; formula on the printout; unclipped values in the breath test", "Readings above 100 must be kept for relative measurements"],
    ["R-3 Result read as a diagnosis", "Not yet known", "Statement on every page; doctor advice; comprehension test prepared", "Needs R9 data"],
    ["R-4 Ethics approval late", "Yes", "Synthetic, UCDDB and self-tests done without volunteers; user test materials ready", "Request approval at the same time as the proposal"],
    ["R-5 Laptop sleeps or Wi-Fi drops", "Yes (laptop joined a café network)", "Three known networks; keep-awake; setup checklist", "Real homes have several networks; the guide must say which one to use"],
    ["R-6 Network only on 5 GHz", "Yes (phone hotspot)", "Compatibility setting in the guide", "Check the radio band first when a device does not connect"],
    ["R-7 PPG-to-SpO₂ stage untested on real desaturations", "Partly resolved", "Breath-hold drops of 3–8 points detected", "A healthy subject's breath-hold is a weak stimulus"],
    ["R-10 Cut-off chosen on 25 nights", "Open", "Leave-one-out estimate with CIs; BME review", "Check on a second dataset"],
  ], [28, 16, 32, 24]),
  caption("Table", "Risk register outcome"),
  H2("10.4  Use of software and AI tools"),
  B("**Design and coding tools:** Arduino CLI, Python, FastAPI, NumPy/SciPy, SQLite, Android Gradle, Git/GitHub, a web browser and Playwright for rendering screenshots and PDFs; Microsoft Word for this report."),
  B("**Claude (Anthropic), an AI assistant,** was used throughout the project: to help write and debug the firmware, server, web and Android code; to run and analyse the tests (database timestamp analysis, breath-test re-scoring, figure generation); to draft the assignment documents; and to draft this report from the team's code, data and earlier assignments. The team checked its output by running the code on the hardware, comparing results with the raw data in the database and reviewing every section of the text; numbers in Section 7 were taken from the database and test logs, not from the AI's text."),
  B("**Gemini (Google), an AI assistant,** was used once to review the proposal and prototype code; the team checked each suggestion before applying it."),
  B("No AI tool output is cited as a source. All references were checked by the team."),
);

// ---------------- 11 CONCLUSIONS ----------------
add(
  H1("11  Conclusions and Future Work"),
  H2("11.1  Achievement of objectives"),
  P("Table 25 summarises how far each objective from Section 1.3 was achieved."),
  table(["#", "Objective (Section 1.3)", "Achieved?", "Evidence"], [
    ["O1", "Whole-night recording without data loss", "Partly", "Sections 7.3.1–7.3.2; Tables 13–14; Figure 6"],
    ["O2", "Correct event counting, artifact rejection, breath-hold detection", "Partly", "Sections 7.3.3–7.3.4; Tables 15–16; Figures 7–8"],
    ["O3", "Agreement with clinical PSG scoring", "Yes", "Section 7.3.4; Table 17; Figure 9"],
    ["O4", "Easy setup and understandable report", "Not yet tested", "Section 7.4"],
    ["O5", "BOM ≤ ₺1,500", "Yes (estimate)", "Section 9; Table 21 (approximate prices)"],
    ["O6", "Consent, local storage, export, deletion, no diagnosis claim", "Yes", "Sections 5.4.4 and 8; Table 12"],
  ], [7, 45, 16, 32]),
  caption("Table", "Achievement of objectives"),
  H2("11.2  Conclusions"),
  P("The evidence shows that a low-cost finger sensor, an ESP32 and the user's own laptop can produce an overnight oximetry record and a screening result of useful quality. The data path is robust: a real night of almost five hours over Wi-Fi arrived with no gap longer than 43 ms, and a 4.5-minute server outage lost no samples. The analysis is accurate where ground truth exists: an ODI error of 3.9% on synthetic nights and, at the adopted cut-off, 86% sensitivity and 82% specificity against clinical AHI on 25 PSG nights. Privacy and honesty requirements are met by design."),
  P("The product does **not** yet fully prove that it meets the real need. Only one real night was recorded and it was shorter than 6 h; the breath-hold test detected a real desaturation in only 56% of attempts; and no user has yet set up the device or read a report without help. The main technical limitations are the uncalibrated SpO₂ curve, which is acceptable for relative drops but not for absolute values, and the sensitivity of a finger sensor to motion and contact. The product is a credible pre-screening prototype, not a medical device."),
  H2("11.3  Future work and recommendations"),
  N("**Complete the open verification** (highest priority): 2–3 nights of ≥ 6 h by at least two team members (R1); a Wi-Fi-off outage and an injected-hang watchdog test (R2); at least three more exhale-method breath-holds (R5); the usability and comprehension test with ≥ 8 volunteers after approval (R8, R9).", "fut"),
  N("**Make the breath-hold test more reliable:** guide a full, timed exhalation, extend the recovery window to 60 s because the minimum arrives up to 35 s after the hold starts, and reject attempts whose baseline is above 102.", "fut"),
  N("**Check the cut-off ODI3 ≥ 10 on a second public dataset** with more subjects (e.g. a larger PhysioNet or NSRR cohort) to narrow the confidence intervals.", "fut"),
  N("**Mechanical:** a 3D-printed, ventilated finger clip with strain relief for the cable to reduce motion artifacts and contact loss.", "fut"),
  N("**Hardware independence from the laptop:** store the night on the ESP32 (SD card or flash) and upload in the morning, so that a sleeping laptop or a network change cannot affect the night.", "fut"),
  N("**Opt-in assistant:** if added, it should receive only anonymised summary numbers and answer within the approved FAQ content.", "fut"),
  H2("11.4  Reflection on the design process"),
  P("Working across disciplines changed several decisions. The BME view turned the product from \"a cheap PSG\" into \"a first step before a sleep study\", and it set the thresholds, the wording of the risk messages and the decision to rely on drops rather than absolute SpO₂. The software side made it possible to validate the algorithm on public clinical data long before any real night, which de-risked the most important requirement early. The lack of an EE member was manageable because the electrical design was kept to commercial modules at low voltage."),
  P("At each step we would do some things differently. **Problem definition:** request ethics or instructor approval for volunteer tests at the very start, since it became the main blocker. **Concept selection:** the decision held up, but comfort was under-weighted; the clip should have been designed in parallel. **Detailed design:** writing the firmware's outage behaviour as an explicit requirement found a real flaw (restart after 4 min) before testing. **Testing:** start full-night recordings earlier and with more than one person, and agree the breath-hold procedure with the BME member before the first attempt rather than after. **Data handling:** do not delete failed test results; every attempt is evidence."),
);

// ---------------- REFERENCES ----------------
const refs = [
  "A. V. Benjafield et al., \"Estimation of the global prevalence and burden of obstructive sleep apnoea: a literature-based analysis,\" *Lancet Respir. Med.*, vol. 7, no. 8, pp. 687–698, 2019.",
  "T. Young, L. Evans, L. Finn, and M. Palta, \"Estimation of the clinically diagnosed proportion of sleep apnea syndrome in middle-aged men and women,\" *Sleep*, vol. 20, no. 9, pp. 705–706, 1997.",
  "V. K. Kapur et al., \"Clinical practice guideline for diagnostic testing for adult obstructive sleep apnea: an American Academy of Sleep Medicine clinical practice guideline,\" *J. Clin. Sleep Med.*, vol. 13, no. 3, pp. 479–504, 2017.",
  "American Academy of Sleep Medicine, *The AASM Manual for the Scoring of Sleep and Associated Events: Rules, Terminology and Technical Specifications*. Darien, IL, USA: AASM, Version 3, 2023.",
  "F. Chung et al., \"STOP questionnaire: a tool to screen patients for obstructive sleep apnea,\" *Anesthesiology*, vol. 108, no. 5, pp. 812–821, 2008.",
  "Maxim Integrated (Analog Devices), \"MAX30102 high-sensitivity pulse oximeter and heart-rate sensor for wearable health,\" datasheet, Rev. 1, 2018. [Online]. Available: https://www.analog.com/media/en/technical-documentation/data-sheets/max30102.pdf (accessed 13 Dec. 2026).",
  "M. W. Sjoding, R. P. Dickson, T. J. Iwashyna, S. E. Gay, and T. S. Valley, \"Racial bias in pulse oximetry measurement,\" *N. Engl. J. Med.*, vol. 383, no. 25, pp. 2477–2478, 2020.",
  "Overnight oximetry diagnostic-accuracy studies: PubMed Central article PMC11217622. [Online]. Available: https://pmc.ncbi.nlm.nih.gov/articles/PMC11217622/; and *J. Med. Internet Res.*, vol. 28, e80349, 2026. [Online]. Available: https://www.jmir.org/2026/1/e80349 (accessed 13 Dec. 2026).",
  "A. L. Goldberger et al., \"PhysioBank, PhysioToolkit, and PhysioNet: components of a new research resource for complex physiologic signals,\" *Circulation*, vol. 101, no. 23, pp. e215–e220, 2000; St. Vincent's University Hospital / University College Dublin Sleep Apnea Database. [Online]. Available: https://physionet.org/content/ucddb/",
  "Samsung Electronics, \"Samsung's sleep apnea feature on Galaxy Watch becomes first of its kind authorized by U.S. FDA,\" Samsung Newsroom, Feb. 2024. [Online]. Available: https://news.samsung.com",
  "Republic of Türkiye, *Law No. 6698 on the Protection of Personal Data (KVKK)*, Official Gazette no. 29677, Apr. 2016, Art. 6.",
  "ISO, *Medical electrical equipment – Part 2-61: Particular requirements for basic safety and essential performance of pulse oximeter equipment*, ISO 80601-2-61:2017.",
  "IEC, *Medical electrical equipment – Part 1: General requirements for basic safety and essential performance*, IEC 60601-1:2005+A1:2012+A2:2020.",
  "European Parliament and Council, *Regulation (EU) 2017/745 on medical devices*, Official Journal of the European Union, L 117, 2017.",
  "IEC, *Medical devices – Part 1: Application of usability engineering to medical devices*, IEC 62366-1:2015.",
  "F. Chung, H. R. Abdullah, and P. Liao, \"STOP-Bang questionnaire: a practical approach to screen for obstructive sleep apnea,\" *Chest*, vol. 149, no. 3, pp. 631–638, 2016.",
  "J. G. Webster, Ed., *Design of Pulse Oximeters*. Bristol, U.K.: Institute of Physics Publishing, 1997.",
  "Espressif Systems, \"ESP32 series datasheet.\" [Online]. Available: https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf (accessed 13 Dec. 2026).",
  "J. Brooke, \"SUS: a 'quick and dirty' usability scale,\" in *Usability Evaluation in Industry*, P. W. Jordan et al., Eds. London, U.K.: Taylor & Francis, 1996, pp. 189–194.",
  "S. Khandani, \"Engineering design process,\" handout, 2005.",
];
add(H1("References"));
refs.forEach((r, i) => add(new Paragraph({ children: [new TextRun(`[${i + 1}]\t`), ...runs(r)], tabStops: [{ type: TabStopType.LEFT, position: 560 }], indent: { left: 560, hanging: 560 }, spacing: { after: 80 } })));
add(P("*The design process followed the steps in [20].*", { run: { size: 19 } }));

// ---------------- APPENDICES ----------------
add(
  H1("Appendices"),
  table(["Appendix", "Content", "Notes"], [
    ["A", "User manual", "Set-up, operation, troubleshooting and safety warnings"],
    ["B", "Source code", "Repository link and folder structure"],
    ["C", "Schematic", "Wiring (Figure 2) and pin table"],
    ["D", "Raw test data", "Summary of data behind Section 7 and where it is stored"],
    ["E", "Datasheet extracts", "MAX30102 and ESP32 values used in the design"],
  ], [12, 30, 58]),
  H2("Appendix A – User manual"),
  P("**What the product does.** Uyku Tarama records your blood-oxygen level and pulse while you sleep and gives you a short morning report. It shows whether there are repeated drops in oxygen that can be a sign of sleep apnea, and what to do next. **It does not diagnose any disease.** If you snore loudly, feel sleepy during the day or someone has seen you stop breathing in your sleep, see a doctor whatever the result."),
  P("**In the box:** finger sensor on a soft strap with cable; ESP32 board; USB cable and 5 V adapter. You also need a laptop or PC with Wi-Fi, and optionally an Android phone."),
  P("**First-time set-up (about 5 minutes)**"),
  N("On the laptop, open a terminal in the project folder and run *./run.sh*; the first run installs the Python packages. Keep the laptop on mains power.", "man1"),
  N("Make sure the laptop and the sensor use the **same 2.4 GHz Wi-Fi network**. On a phone hotspot, turn on \"Maximize compatibility\".", "man1"),
  N("Open *http://localhost:8003* on the laptop, or *http://<laptop IP address>:8003* on a phone. On Android you can instead install *UykuTarama.apk* from that address; the app finds the laptop by itself or lets you type its address.", "man1"),
  N("Create an account and read and accept the consent text. Fill in your profile (age, sex, height, weight, neck circumference) and the four questions.", "man1"),
  N("Plug the ESP32 into the USB adapter. Within about one minute the home screen should say that the sensor is connected.", "man1"),
  P("**Every night**"),
  N("Put the sensor on the pad of a finger of your non-dominant hand, window against the skin, and close the strap firmly but not tightly. Route the cable along your hand.", "man2"),
  N("Wait until the signal card says \"Sinyal iyi\" (signal good) and press **Kaydı başlat** (start recording). Recording starts after 30 s of good signal and the screen turns dark.", "man2"),
  N("Sleep normally. Leave the laptop open and on power.", "man2"),
  N("In the morning, press **Kaydı bitir** (stop) and open the report. Read \"Kısaca\" and \"Sonraki adımlar\". Use **Doktor için yazdır / PDF** to print a page for your doctor.", "man2"),
  N("For a reliable result, record at least 4 hours of valid sleep; two or three nights are better than one.", "man2"),
  P("**Reading the report.** *Düşük* (low): no clear risk sign. *Dikkat* (attention): some risk signs; talk to a doctor. *Önemli* (important): a sleep-laboratory assessment is strongly recommended. ODI is the number of oxygen drops per hour; under 5 is normal."),
  P("**Troubleshooting**"),
  table(["Problem", "What to do"], [
    ["\"Sensör bağlı değil\" (sensor not connected)", "Check the ESP32 has power; check laptop and sensor are on the same 2.4 GHz network; wait one minute; open \"Bağlanmıyor mu?\" for the checklist."],
    ["\"Parmağını yerleştir\" (place your finger)", "Push the finger fully onto the window; tighten the strap a little."],
    ["\"Kıpırdama\" / signal moving", "Keep the hand still; the strap may be loose; warm cold fingers."],
    ["Report says less than 4 valid hours", "The sensor slipped or the night was short; record another night."],
    ["Nothing recorded in the morning", "The laptop slept or changed network; keep it on power with the lid open and turn off auto-join for other networks."],
  ], [32, 68]),
  P("**Safety warnings.** Use only a certified USB adapter or a computer port. Do not use on broken skin; remove the strap if it hurts or leaves marks. Do not use the breath-hold test if you have heart or lung disease, are pregnant or have fainted before; hold your breath for no more than 30 seconds, seated. Clean the sensor with an alcohol wipe before another person uses it. Keep the device away from water. Your data stays on your own computer; you can export or delete it at any time from the profile page."),
  H2("Appendix B – Source code"),
  P(`Repository: **${REPO}**. The code builds with Arduino CLI (firmware), Python 3 with the packages in *backend/requirements.txt* (server) and Android Gradle (app). Wi-Fi credentials go into *firmware/wifi_logger/secrets.h*, created from *secrets.example.h*; it is not in the repository.`),
  table(["Folder", "Content"], [
    ["firmware/wifi_logger", "Main ESP32 firmware: sensor task, ring buffer, upload task, known networks, watchdog"],
    ["firmware/i2c_scan, pin_finder, raw_stream, sensor_test, spo2_test", "Bring-up and test sketches used during hardware development"],
    ["backend/app", "main.py (API and routes), db.py (SQLite), ppg.py (live vitals), report.py (overnight pipeline), screening.py (STOP-Bang and risk)"],
    ["frontend", "Web pages: index (home and live), rapor (report), geceler (trend), nefes (breath-hold), profil, sss (FAQ), kvkk (consent), nasil (how it works), giris (login)"],
    ["android", "WebView app that finds the server on the local network and opens downloaded files"],
    ["tools", "sentetik_gece.py (synthetic nights), dogrulama_sentetik.py, dogrulama_ucddb.py (validation), analyze.py, serial_read.py"],
    ["docs", "Assignment sources, results summary, user-test form, sample reports and scoring workbook"],
    ["run.sh", "Starts the server on port 8003"],
  ], [34, 66]),
  H2("Appendix C – Schematic"),
  P("The circuit consists of two modules connected as in Figure 2. Pin table: MAX30102 VIN → ESP32 3V3; GND → GND; SDA → GPIO 21; SCL → GPIO 22; INT not connected. The ESP32 is powered through its micro-USB connector (5 V). The module provides its own 1.8 V regulator for the sensor core and I²C pull-up resistors. No PCB was designed; the modules are connected with jumper wires and a four-core cable."),
  H2("Appendix D – Raw test data"),
  P("The raw data is stored in the local SQLite database (*data/uyku.db*), which is excluded from the repository because it contains health data. It is available from the team on request."),
  table(["Data set", "Content", "Size"], [
    ["Recording 7 (6–7 Dec 2026)", "Raw red/IR samples with timestamps; report JSON with per-3-s SpO₂, baseline and heart rate", "461,728 samples"],
    ["Outage tests 1–2 (9 Dec 2026)", "Server stop/start timestamps (epoch ms): test 1 1796825349254 / 1796825350329 / 1796825621395; test 2 1796825762839 / 1796825763919 / 1796826125008", "2 tests"],
    ["Breath tests 1–10", "Baseline, lowest, drop, hold time and per-second SpO₂ series (JSON) for tests 1, 5–10; values of 2–3 from the team's notes", "9 attempts"],
    ["Synthetic nights", "12 nights generated by tools/sentetik_gece.py (reproducible)", "12 × 8 h"],
    ["UCDDB", "25 PSG recordings from PhysioNet; results from tools/dogrulama_ucddb.py", "25 nights"],
    ["Sample reports A/B/C", "Demo accounts with synthetic 7-h nights for the user test", "3 nights"],
  ], [24, 60, 16]),
  H2("Appendix E – Datasheet extracts"),
  table(["Part", "Parameter", "Value used"], [
    ["MAX30102 [6]", "LED wavelengths", "Red 660 nm, IR 880 nm"],
    ["MAX30102 [6]", "ADC resolution / pulse width", "18 bit at 411 µs"],
    ["MAX30102 [6]", "Sample rate / averaging", "100 samples/s, average of 4"],
    ["MAX30102 [6]", "LED current setting", "0x3C (60) ≈ 12 mA (0.2 mA per step)"],
    ["MAX30102 [6]", "ADC full scale", "16,384 nA"],
    ["MAX30102 [6]", "Interface", "I²C, address 0x57"],
    ["ESP32 [18]", "Cores / clock", "2 × Xtensa LX6, up to 240 MHz"],
    ["ESP32 [18]", "Data RAM", "≈ 320 KiB available to the application"],
    ["ESP32 [18]", "Wi-Fi", "802.11 b/g/n, 2.4 GHz only"],
  ], [20, 40, 40]),
);

// ---------------- assemble ----------------
const final = [];
for (const x of body) {
  if (x === "__FIGURES__") figures.forEach((f) => final.push(new Paragraph({ children: [new TextRun({ text: f, size: 20 })], spacing: { after: 40 } })));
  else if (x === "__TABLES__") tables.forEach((f) => final.push(new Paragraph({ children: [new TextRun({ text: f, size: 20 })], spacing: { after: 40 } })));
  else final.push(x);
}

const numbering = { config: [
  { reference: "bul", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 280 } } } },
                               { level: 1, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 900, hanging: 280 } } } }] },
  ...["num", "pipe", "build", "fut", "man1", "man2"].map((r) => ({ reference: r, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 320 } } } }] })),
] };

const doc = new Document({
  creator: "Team 24", title: "Team 24 – Final Project Technical Report",

  styles: {
    default: { document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { line: 276 } } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 32, bold: true, color: NAVY }, paragraph: { spacing: { before: 240, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 26, bold: true, color: NAVY }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 23, bold: true, color: "333333" }, paragraph: { spacing: { before: 180, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering,
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: "Team 24 – Final Project Technical Report", size: 16, color: "7F7F7F" })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
    children: final,
  }],
});
Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(path.join(F, "Team24_FinalReport.docx"), buf); console.log(figures.join("\n")); console.log(tables.join("\n")); });
