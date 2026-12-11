import { normalizeAttendanceDate } from "./dates.js";
import { readStored, writeStored } from "./storage.js";
const loadSpreadsheet = () => import("xlsx");

// Validate and normalize Bangladesh phone numbers
export function normalizePhoneNumber(phone) {
  if (!phone) return { isValid: false, normalized: "", raw: "" };

  // Remove all non-digit characters except leading +
  let cleaned = String(phone)
    .trim()
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
    .replace(/[\s()-]/g, "");

  // Strip leading +880 or 880 or +
  if (cleaned.startsWith("+880")) {
    cleaned = "0" + cleaned.substring(4);
  } else if (cleaned.startsWith("880")) {
    cleaned = "0" + cleaned.substring(3);
  } else if (cleaned.startsWith("+")) {
    cleaned = cleaned.substring(1);
  }

  // Ensure starts with 01
  if (!cleaned.startsWith("0") && cleaned.length === 10) {
    cleaned = "0" + cleaned;
  }

  // Bangladesh mobile number pattern: 01[3-9]XXXXXXXX (11 digits total)
  const bdRegex = /^01[3-9]\d{8}$/;
  const isValid = bdRegex.test(cleaned);

  return {
    isValid,
    normalized: cleaned,
    raw: phone,
    international: isValid ? "+88" + cleaned : cleaned,
  };
}

// GSM basic characters use one septet; extension characters use two.
const GSM_BASIC = new Set(
  Array.from(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
  ),
);
const GSM_EXTENDED = new Set(Array.from("^{}\\[~]|€\f"));
export function isUnicodeText(text = "") {
  return [...text].some(
    (char) => !GSM_BASIC.has(char) && !GSM_EXTENDED.has(char),
  );
}
export function calculateSMSStats(text = "", ratePerPart = 0.35) {
  const isUnicode = isUnicodeText(text);
  const units = isUnicode
    ? text.length
    : [...text].reduce(
        (sum, char) => sum + (GSM_EXTENDED.has(char) ? 2 : 1),
        0,
      );
  const single = isUnicode ? 70 : 160;
  const multi = isUnicode ? 67 : 153;
  let parts = units ? 1 : 0;
  let used = units;
  if (units > single) {
    used = 0;
    for (const char of text) {
      const size = isUnicode ? char.length : GSM_EXTENDED.has(char) ? 2 : 1;
      if (used + size > multi) {
        parts++;
        used = 0;
      }
      used += size;
    }
  }
  const rate = Number.isFinite(Number(ratePerPart))
    ? Math.max(0, Number(ratePerPart))
    : 0.35;
  return {
    charCount: text.length,
    units,
    isUnicode,
    parts,
    remaining: units <= single ? single - units : multi - used,
    cost: Number((parts * rate).toFixed(2)),
  };
}

function splitEmployeeId(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const match = raw.match(/^([A-Za-z_-]*?)(\d+)$/);
  if (!match) return { raw, prefix: null, num: null };
  return {
    raw,
    prefix: match[1].toLowerCase(),
    num: Number(match[2]),
  };
}

export function matchesIdRange(employeeId, fromId = "", toId = "") {
  const fromRaw = String(fromId ?? "").trim();
  const toRaw = String(toId ?? "").trim();
  if (!fromRaw && !toRaw) return true;

  const target = splitEmployeeId(employeeId);
  if (!target) return false;

  const from = splitEmployeeId(fromRaw);
  const to = splitEmployeeId(toRaw);

  const canUseNumeric =
    target.num !== null &&
    (!from || from.num !== null) &&
    (!to || to.num !== null);

  if (canUseNumeric) {
    const prefixes = [from?.prefix, to?.prefix].filter((p) => p);
    const sameExplicitPrefix =
      prefixes.length <= 1 || new Set(prefixes).size === 1;

    if (sameExplicitPrefix) {
      const requiredPrefix = prefixes[0] || "";
      if (requiredPrefix && target.prefix !== requiredPrefix) {
        return false;
      }
      const min = from && to ? Math.min(from.num, to.num) : from?.num ?? -Infinity;
      const max = from && to ? Math.max(from.num, to.num) : to?.num ?? Infinity;
      return target.num >= min && target.num <= max;
    }
  }

  const cmp = (a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  if (from && to && cmp(from.raw, to.raw) > 0) {
    return cmp(target.raw, to.raw) >= 0 && cmp(target.raw, from.raw) <= 0;
  }
  if (from && cmp(target.raw, from.raw) < 0) return false;
  if (to && cmp(target.raw, to.raw) > 0) return false;
  return true;
}

export function getEmployeeGroup(record) {
  const id = String(record?.employeeId ?? "").trim().toUpperCase();
  if (id.startsWith("KADS")) return "staff";
  if (id.startsWith("KADW")) return "worker";
  const empType = String(record?.employeeType ?? "").trim().toLowerCase();
  if (empType === "staff" || empType === "office") return "staff";
  return "worker";
}

export function resolveMessageTemplate(messageInput, record) {
  if (
    messageInput &&
    typeof messageInput === "object" &&
    messageInput.mode === "split"
  ) {
    return getEmployeeGroup(record) === "staff"
      ? String(messageInput.staff ?? "")
      : String(messageInput.worker ?? "");
  }
  return String(messageInput ?? "");
}

// Replace template variables
export function renderTemplate(template, record, absentDate = "") {
  if (!template) return "";

  const fallbackType =
    String(record?.employeeId ?? "").trim().toUpperCase().startsWith("KADS")
      ? "Staff"
      : String(record?.employeeId ?? "").trim().toUpperCase().startsWith("KADW")
        ? "Worker"
        : "";

  const replacements = {
    "{Name}": record.name || "",
    "{ID}": record.employeeId || "",
    "{Line}": record.line ? `Line ${record.line}` : "",
    "{Shift}": record.shift || "",
    "{AbsentDays}":
      record.absentDays !== undefined ? String(record.absentDays) : "1",
    "{LastPresentDate}": record.lastPresentDate || "",
    "{Date}": absentDate || "",
    "{Designation}": record.designation || "",
    "{EmployeeType}": record.employeeType || fallbackType,
    "{Company}": "K.A. Design Wear Ltd.",
  };

  return template.replace(/\{[A-Za-z]+\}/g, (key) => replacements[key] ?? key);
}

// Standard templates
export const DEFAULT_TEMPLATES = [
  {
    id: "bangla_day1",
    name: "Bangla - ১ম দিন অনুপস্থিতি নোটিশ",
    category: "Bangla",
    text: "সম্মানিত {Name} (ID: {ID}), আপনি আজ {Date} তারিখে কর্মস্থলে অনুপস্থিত। অনুপস্থিতির সুনির্দিষ্ট কারণ অবিলম্বে আপনার সুপারভাইজারকে জানান। - K.A. Design Wear Ltd.",
  },
  {
    id: "bangla_severe",
    name: "Bangla - জরুরি সতর্কতা (বহুদিন অনুপস্থিত)",
    category: "Bangla",
    text: "জরুরি নোটিশ: {Name} (ID: {ID}), আপনি বিগত {AbsentDays} দিন যাবত কর্মস্থলে অনুপস্থিত (সর্বশেষ উপস্থিত: {LastPresentDate})। অবিলম্বে HR বিভাগে যোগাযোগ করার নির্দেশ দেওয়া যাচ্ছে। - K.A. Design Wear Ltd.",
  },
  {
    id: "bangla_line_notice",
    name: "Bangla - লাইন ভিত্তিক নোটিশ",
    category: "Bangla",
    text: "জরুরি নোটিশ: {Name}, {Line}-এ আপনার অনুপস্থিতি লিপিবদ্ধ হয়েছে ({Date})। কোনো সমস্যা থাকলে দ্রুত লাইন ইনচার্জের সাথে যোগাযোগ করুন। - K.A. Design Wear Ltd.",
  },
  {
    id: "english_standard",
    name: "English - Daily Absent Reminder",
    category: "English",
    text: "Dear {Name} ({ID}), you are marked absent on {Date} at K.A. Design Wear Ltd. ({Line}). Please report the reason to your supervisor immediately.",
  },
  {
    id: "english_critical",
    name: "English - Multi-Day Critical Alert",
    category: "English",
    text: "CRITICAL NOTICE: {Name} ({ID}), you have been absent for {AbsentDays} consecutive days since {LastPresentDate}. Please report to HR immediately. - K.A. Design Wear Ltd.",
  },
];

export const ATTENDANCE_SPLIT_DEFAULTS = {
  staff:
    "সম্মানিত {Name} (ID: {ID}), আপনি আজ {Date} তারিখে কর্মস্থলে অনুপস্থিত। অনুপস্থিতির সুনির্দিষ্ট কারণ অবিলম্বে HR বিভাগে জানান। - K.A. Design Wear Ltd.",
  worker:
    "সম্মানিত {Name} (ID: {ID}), আপনি আজ {Date} তারিখে কর্মস্থলে অনুপস্থিত। অনুপস্থিতির সুনির্দিষ্ট কারণ অবিলম্বে আপনার সুপারভাইজারকে জানান। - K.A. Design Wear Ltd.",
};

export const STAFF_ATTENDANCE_TEMPLATES = [
  {
    id: "staff_bangla_day1",
    name: "Bangla - ১ম দিন অনুপস্থিতি (HR বিভাগ)",
    category: "Bangla",
    text: ATTENDANCE_SPLIT_DEFAULTS.staff,
  },
  {
    id: "staff_bangla_severe",
    name: "Bangla - বহুদিন অনুপস্থিত (HR বিভাগ)",
    category: "Bangla",
    text: "জরুরি নোটিশ: {Name} (ID: {ID}), আপনি বিগত {AbsentDays} দিন যাবত কর্মস্থলে অনুপস্থিত (সর্বশেষ উপস্থিত: {LastPresentDate})। অবিলম্বে HR বিভাগে রিপোর্ট করার নির্দেশ দেওয়া যাচ্ছে। - K.A. Design Wear Ltd.",
  },
  {
    id: "staff_english_day1",
    name: "English - Absent Reminder (HR Division)",
    category: "English",
    text: "Dear {Name} ({ID}), you are marked absent on {Date} at K.A. Design Wear Ltd. Please report the reason to the HR Division immediately.",
  },
  {
    id: "staff_english_severe",
    name: "English - Multi-Day Alert (HR Division)",
    category: "English",
    text: "URGENT NOTICE: {Name} ({ID}), you have been absent for {AbsentDays} consecutive days since {LastPresentDate}. Please report to the HR Division immediately. - K.A. Design Wear Ltd.",
  },
];

export const EMERGENCY_SPLIT_DEFAULTS = {
  staff:
    "জরুরি নোটিশ: সম্মানিত {Name} ({ID}), অনিবার্য কারণবশত {Date} তারিখে কারখানা বন্ধ (জরুরি ছুটি) থাকবে। পরবর্তী নির্দেশনার জন্য HR বিভাগে যোগাযোগ করার অনুরোধ করা হলো। - K.A. Design Wear Ltd.",
  worker:
    "জরুরি নোটিশ: সম্মানিত {Name} ({ID}), অনিবার্য কারণবশত {Date} তারিখে কারখানার সকল উৎপাদন কার্যক্রম বন্ধ (জরুরি ছুটি) থাকবে। পরবর্তী নির্দেশনা না দেওয়া পর্যন্ত অনুগ্রহ করে অপেক্ষা করুন। - K.A. Design Wear Ltd.",
};

export const STAFF_EMERGENCY_TEMPLATES = [
  {
    id: "staff_emergency_chuti_bn",
    name: "Bangla - জরুরি ছুটি ঘোষণা (HR বিভাগ)",
    category: "Bangla",
    text: EMERGENCY_SPLIT_DEFAULTS.staff,
  },
  {
    id: "staff_emergency_reopen_bn",
    name: "Bangla - কারখানা চালু নোটিশ (HR বিভাগ)",
    category: "Bangla",
    text: "জরুরি নোটিশ: সম্মানিত {Name} ({ID}), {Date} তারিখ থেকে কারখানা যথাসময়ে চালু থাকবে। প্রয়োজনে HR বিভাগে যোগাযোগ করে নির্ধারিত সময়ে উপস্থিত থাকুন। - K.A. Design Wear Ltd.",
  },
  {
    id: "staff_emergency_duty_bn",
    name: "Bangla - ডিউটি / সময়সূচি পরিবর্তন (HR বিভাগ)",
    category: "Bangla",
    text: "জরুরি নোটিশ: {Name} ({ID}), {Date} তারিখে আপনার ডিউটি সময়সূচি পরিবর্তন করা হয়েছে। বিস্তারিত জানতে অবিলম্বে HR বিভাগে যোগাযোগ করুন। - K.A. Design Wear Ltd.",
  },
  {
    id: "staff_emergency_chuti_en",
    name: "English - Emergency Holiday (HR Division)",
    category: "English",
    text: "URGENT NOTICE: Dear {Name} ({ID}), K.A. Design Wear Ltd. will remain closed on {Date} (Emergency Holiday). Please coordinate with the HR Division for further updates.",
  },
  {
    id: "staff_emergency_urgent_en",
    name: "English - Urgent Notice (HR Division)",
    category: "English",
    text: "URGENT NOTICE: Dear {Name} ({ID}), please report to or contact the HR Division immediately regarding {Date}. - K.A. Design Wear Ltd.",
  },
];

export const EMERGENCY_TEMPLATES = [
  {
    id: "emergency_chuti_bn",
    name: "Bangla - জরুরি ছুটি ঘোষণা (Emergency Chuti)",
    category: "Bangla",
    text: "জরুরি নোটিশ: সম্মানিত {Name} ({ID}), অনিবার্য কারণবশত {Date} তারিখে কারখানার সকল কার্যক্রম বন্ধ (জরুরি ছুটি) থাকবে। পরবর্তী নির্দেশনা না দেওয়া পর্যন্ত অনুগ্রহ করে অপেক্ষা করুন। - K.A. Design Wear Ltd.",
  },
  {
    id: "emergency_reopen_bn",
    name: "Bangla - কারখানা চালু / উপস্থিতি নোটিশ",
    category: "Bangla",
    text: "জরুরি নোটিশ: সম্মানিত {Name} ({ID}), {Date} তারিখ থেকে কারখানা যথাসময়ে চালু থাকবে। অনুগ্রহ করে নির্ধারিত সময়ে কর্মস্থলে উপস্থিত থাকুন। - K.A. Design Wear Ltd.",
  },
  {
    id: "emergency_duty_bn",
    name: "Bangla - জরুরি ডিউটি / শিফট পরিবর্তন",
    category: "Bangla",
    text: "জরুরি নোটিশ: {Name} ({ID}), {Date} তারিখে আপনার ডিউটি সময়সূচি পরিবর্তন করা হয়েছে। বিস্তারিত জানতে সুপারভাইজার বা HR বিভাগে যোগাযোগ করুন। - K.A. Design Wear Ltd.",
  },
  {
    id: "emergency_chuti_en",
    name: "English - Emergency Holiday / Closure",
    category: "English",
    text: "URGENT NOTICE: Dear {Name} ({ID}), due to unavoidable circumstances, K.A. Design Wear Ltd. will remain closed on {Date} (Emergency Holiday). Further updates will follow.",
  },
  {
    id: "emergency_staff_en",
    name: "English - Urgent Team Notice",
    category: "English",
    text: "URGENT NOTICE: Dear {Name} ({ID}), please contact HR/Admin immediately regarding {Date}. - K.A. Design Wear Ltd.",
  },
];

export const TEMPLATE_OVERRIDES_KEY = "kadw_template_overrides";

export function loadTemplateOverrides() {
  return readStored(
    TEMPLATE_OVERRIDES_KEY,
    {},
    (value) =>
      Boolean(value && typeof value === "object" && !Array.isArray(value)),
  );
}

export function applyTemplateOverrides(templates, overrides = {}) {
  return templates.map((template) => {
    const override = overrides?.[template.id];
    const hasOverride = typeof override === "string";
    return {
      ...template,
      defaultText: template.text,
      text: hasOverride ? override : template.text,
      isEdited: hasOverride && override !== template.text,
    };
  });
}

export function saveTemplateOverride(templateId, text) {
  const current = loadTemplateOverrides();
  const next = { ...current, [templateId]: String(text ?? "") };
  writeStored(TEMPLATE_OVERRIDES_KEY, next);
  return next;
}

export function resetTemplateOverride(templateId) {
  const current = loadTemplateOverrides();
  if (!(templateId in current)) return current;
  const next = { ...current };
  delete next[templateId];
  writeStored(TEMPLATE_OVERRIDES_KEY, next);
  return next;
}

const cleanHeader = (header) =>
  String(header ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const aliases = {
  employeeId: ["employeeid", "empid", "id", "cardno", "card"],
  name: ["name", "employeename", "workername"],
  designation: ["designation", "desig", "post", "role"],
  employeeType: ["employeetype", "emptype", "type", "category", "stafftype"],
  line: ["line", "lineno", "section"],
  shift: ["shift", "shifttype"],
  lastPresentDate: [
    "lastpresentdate",
    "lastattendance",
    "lastattendancedate",
    "presentdate",
  ],
  absentDays: [
    "absentdays",
    "noofabsentdays",
    "daysabsent",
    "absent",
    "noofabsent",
  ],
  mobileNo: [
    "mobileno",
    "mobile",
    "mobilenumber",
    "phone",
    "phoneno",
    "phonenumber",
    "contact",
    "contactno",
    "cell",
  ],
};

function resolveHeaderMap(rows, allowHeaderless, headerlessMapFn) {
  const headerIndex = rows.findIndex((row) => {
    const keys = row.map(cleanHeader);
    return (
      aliases.employeeId.some((key) => keys.includes(key)) &&
      aliases.name.some((key) => keys.includes(key))
    );
  });
  if (headerIndex >= 0) {
    const headers = rows[headerIndex].map(cleanHeader);
    const map = Object.fromEntries(
      Object.entries(aliases).map(([field, keys]) => [
        field,
        headers.findIndex((header) => keys.includes(header)),
      ]),
    );
    return { headerIndex, map };
  }
  if (!allowHeaderless) {
    throw new Error(
      "Employee ID and Name columns are required. Download the template for an example.",
    );
  }
  const firstRow = rows.find((row) =>
    row.some((cell) => String(cell ?? "").trim()),
  );
  const trimmed = firstRow ? [...firstRow] : [];
  while (trimmed.length && !String(trimmed[trimmed.length - 1] ?? "").trim()) {
    trimmed.pop();
  }
  const fields = headerlessMapFn(trimmed.length);
  return {
    headerIndex: -1,
    map: Object.fromEntries(fields.map((field, index) => [field, index])),
  };
}

function iterateEmployeeRows(rows, headerIndex, map, transformRow) {
  const ids = new Set();
  const records = [];
  for (const [offset, row] of rows.slice(headerIndex + 1).entries()) {
    if (!row.some((value) => String(value ?? "").trim())) continue;
    const get = (field) =>
      map[field] >= 0 ? String(row[map[field]] ?? "").trim() : "";
    const employeeId = get("employeeId"),
      name = get("name");
    if (
      /^(grand\s*)?total(?:\s|:|$)/i.test(employeeId) ||
      /^(grand\s*)?total(?:\s|:|$)/i.test(name)
    )
      continue;
    if (!employeeId || !name)
      throw new Error(
        "Row " +
          (headerIndex + offset + 2) +
          ": employee ID and name are required.",
      );
    if (ids.has(employeeId.toLowerCase()))
      throw new Error(
        "Duplicate employee ID: " +
          employeeId +
          ". Remove duplicate rows before importing.",
      );
    ids.add(employeeId.toLowerCase());
    records.push(transformRow({ sl: records.length + 1, employeeId, name, get }));
  }
  if (!records.length)
    throw new Error(
      "No employee rows found. Add records below the column headers.",
    );
  return records;
}

export function parseAttendanceRows(rows, allowHeaderless = false) {
  const { headerIndex, map } = resolveHeaderMap(rows, allowHeaderless, (count) => {
    const fields =
      count === 9
        ? [
            "sl",
            "employeeId",
            "name",
            "designation",
            "line",
            "shift",
            "lastPresentDate",
            "absentDays",
            "mobileNo",
          ]
        : count === 3
          ? ["employeeId", "name", "mobileNo"]
          : null;
    if (!fields)
      throw new Error(
        "Include column headers, or paste 3 columns (ID, Name, Mobile) or the 9 template columns.",
      );
    return fields;
  });
  const records = iterateEmployeeRows(
    rows,
    headerIndex,
    map,
    ({ sl, employeeId, name, get }) => {
      const rawDays = get("absentDays");
      const days = rawDays === "" ? 1 : Number(rawDays);
      if (!Number.isInteger(days) || days < 1)
        throw new Error(
          "Invalid absent days for " +
            employeeId +
            ". Use a positive whole number.",
        );
      let lastPresentDate = get("lastPresentDate");
      if (/^\d{5}$/.test(lastPresentDate))
        lastPresentDate = new Date(
          Date.UTC(1899, 11, 30) + Number(lastPresentDate) * 86400000,
        ).toLocaleDateString("en-GB", {
          timeZone: "UTC",
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
      return {
        sl,
        employeeId,
        name,
        designation: get("designation"),
        line: get("line"),
        shift: get("shift"),
        lastPresentDate,
        absentDays: days,
        mobileNo: get("mobileNo"),
        status: "Pending",
      };
    },
  );
  const dateMatch = rows
    .slice(0, Math.max(0, headerIndex))
    .flat()
    .join(" ")
    .match(
      /Absent\s*Date\s*[:–-]?\s*(\d{1,2}[-/](?:[A-Za-z]{3}|\d{1,2})[-/]\d{4}|\d{4}-\d{2}-\d{2})/i,
    );
  if (dateMatch && !normalizeAttendanceDate(dateMatch[1])) {
    throw new Error(
      "The report contains an invalid attendance date. Correct it before importing.",
    );
  }
  return { records, detectedAbsentDate: dateMatch?.[1] || "" };
}

export function parseEmergencyRows(rows, allowHeaderless = false) {
  const { headerIndex, map } = resolveHeaderMap(rows, allowHeaderless, (count) => {
    const fields =
      count === 6
        ? [
            "sl",
            "employeeId",
            "name",
            "designation",
            "employeeType",
            "mobileNo",
          ]
        : count === 3
          ? ["employeeId", "name", "mobileNo"]
          : null;
    if (!fields)
      throw new Error(
        "Include column headers, or paste 3 columns (ID, Name, Mobile) or the 6 emergency list columns.",
      );
    return fields;
  });
  return iterateEmployeeRows(
    rows,
    headerIndex,
    map,
    ({ sl, employeeId, name, get }) => ({
      sl,
      employeeId,
      name,
      designation: get("designation"),
      employeeType: get("employeeType"),
      mobileNo: get("mobileNo"),
    }),
  );
}

async function readSpreadsheetRows(source, isText = false) {
  const XLSX = await loadSpreadsheet();
  const workbook = isText
    ? XLSX.read(source, { type: "string", raw: true })
    : XLSX.read(await source.arrayBuffer(), { type: "array" });
  const sheetName = workbook.SheetNames[0];
  const worksheet = sheetName ? workbook.Sheets[sheetName] : null;
  if (!worksheet)
    throw new Error(
      isText
        ? "No employee rows found."
        : "File contains no readable worksheets.",
    );
  return XLSX.utils.sheet_to_json(worksheet, {
    header: 1,
    defval: "",
    raw: true,
  });
}

export async function parseAttendanceText(text) {
  return parseAttendanceRows(await readSpreadsheetRows(text, true), true);
}
export async function parseAttendanceFile(file) {
  return parseAttendanceRows(await readSpreadsheetRows(file, false));
}
export async function parseEmergencyText(text) {
  return parseEmergencyRows(await readSpreadsheetRows(text, true), true);
}
export async function parseEmergencyFile(file) {
  return parseEmergencyRows(await readSpreadsheetRows(file, false));
}

// Export sample Excel template
export async function exportSampleExcelTemplate() {
  const XLSX = await loadSpreadsheet();
  const sampleData = [
    {
      SL: 1,
      "Employee ID": "KADW11952",
      Name: "Mst. Sathi Akter",
      Designation: "Junior Sewing Operator",
      Line: "1",
      Shift: "Day",
      "Last Present Date": "10-Sep-2026",
      "No of Absent Days": 3,
      "Mobile No": "01963251202",
    },
    {
      SL: 2,
      "Employee ID": "KADW12002",
      Name: "Azufa Khatun",
      Designation: "Junior Sewing Operator",
      Line: "1",
      Shift: "Day",
      "Last Present Date": "13-Sep-2026",
      "No of Absent Days": 1,
      "Mobile No": "01607656800",
    },
    {
      SL: 3,
      "Employee ID": "KADW12208",
      Name: "Fahima Akter",
      Designation: "Junior Sewing Operator",
      Line: "4",
      Shift: "Day",
      "Last Present Date": "08-Sep-2026",
      "No of Absent Days": 6,
      "Mobile No": "01768958655",
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Daily Absent List");

  XLSX.writeFile(workbook, "KADW_Daily_Absent_List_Template.xlsx");
}

export async function exportEmergencyExcelTemplate() {
  const XLSX = await loadSpreadsheet();
  const sampleData = [
    {
      SL: 1,
      "Employee ID": "KADS5",
      "Employee Name": "Sahidul",
      Designation: "Deputy Production Manager",
      Employee_Type: "Staff",
      "Mobile No": "01741144499",
    },
    {
      SL: 2,
      "Employee ID": "KADW23",
      "Employee Name": "Maksuda",
      Designation: "Junior Sewing Operator",
      Employee_Type: "Worker",
      "Mobile No": "01708049441",
    },
    {
      SL: 3,
      "Employee ID": "KADS40",
      "Employee Name": "Md. Arif Hossain",
      Designation: "Senior Merchandiser",
      Employee_Type: "Office",
      "Mobile No": "01939196876",
    },
  ];
  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Emergency Employee List");
  XLSX.writeFile(workbook, "KADW_Emergency_Message_Template.xlsx");
}

// Export SMS delivery log report
export async function exportDispatchHistoryReport(logs) {
  const XLSX = await loadSpreadsheet();
  if (!logs || logs.length === 0) return;

  const exportRows = logs.map((log) => ({
    Timestamp: log.timestamp,
    "Employee ID": log.employeeId,
    "Employee Name": log.name,
    Line: log.line,
    "Mobile No": log.mobile,
    Status: log.status,
    "Message Parts": log.parts,
    "Cost (BDT)": log.cost,
    "SMS Message": log.message,
    "Gateway Response": log.gatewayResponse || "Success",
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "SMS Dispatch History");

  const filename = `KADW_SMS_Dispatch_Report_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(workbook, filename);
}
