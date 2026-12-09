"use strict";

const readline = require("readline");

// Момент Camunda переводится в UTC и сдвигается на +3 часа: в timestamp без пояса это стенное время UTC+3.
const SHIFT_MS = 3 * 60 * 60 * 1000;

function isBlank(value) {
  return value == null || String(value).trim() === "";
}

function normalizeScalar(value) {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

const STAGE_REPLACEMENTS = {
  "Вывод из эксплуатации": "Вывод модели из эксплуатации",
  "Разаработка модели": "Разработка модели",
};

const STATUS_REPLACEMENTS = {
  "Разработана, в процессе \nвнедрения": "Разработана, в процессе внедрения",
  "Разаработка модели": "В процессе разработки",
};

function normalizeStage(value) {
  if (Object.prototype.hasOwnProperty.call(STAGE_REPLACEMENTS, value)) return STAGE_REPLACEMENTS[value];
  return value;
}

function normalizeStatus(value) {
  if (Object.prototype.hasOwnProperty.call(STATUS_REPLACEMENTS, value)) return STATUS_REPLACEMENTS[value];
  return value;
}

function parseCamundaTime(value) {
  const source = String(value == null ? "" : value).trim();
  const match = source.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|([+-])(\d{2}):?(\d{2}))?$/
  );
  if (!match) {
    const parsed = Date.parse(source);
    if (Number.isNaN(parsed)) {
      throw new Error("Не удалось разобрать время Camunda: " + source);
    }
    return parsed;
  }
  const fraction = (match[7] || "0").slice(0, 3);
  const millis = Number(fraction.padEnd(3, "0"));
  let offsetMinutes = 0;
  if (match[8]) {
    offsetMinutes = (Number(match[9]) * 60 + Number(match[10] || "0")) * (match[8] === "-" ? -1 : 1);
  }
  return (
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
      millis
    ) -
    offsetMinutes * 60 * 1000
  );
}

function formatShifted(epochMs) {
  const shifted = new Date(epochMs + SHIFT_MS);
  const pad = (number, width) => String(number).padStart(width, "0");
  return (
    pad(shifted.getUTCFullYear(), 4) +
    "-" +
    pad(shifted.getUTCMonth() + 1, 2) +
    "-" +
    pad(shifted.getUTCDate(), 2) +
    " " +
    pad(shifted.getUTCHours(), 2) +
    ":" +
    pad(shifted.getUTCMinutes(), 2) +
    ":" +
    pad(shifted.getUTCSeconds(), 2) +
    "." +
    pad(shifted.getUTCMilliseconds(), 3)
  );
}

function asList(data) {
  if (data == null) return [];
  if (Array.isArray(data)) return data;
  if (typeof data !== "object") return [];
  if (Array.isArray(data.data)) return data.data;
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data.rows)) return data.rows;
  const looksLikeError =
    (data.type || data.message) &&
    data.id == null &&
    data.activityId == null &&
    data.name == null &&
    data.processInstanceId == null;
  if (looksLikeError) {
    throw new Error(data.message || data.type || "ошибка Camunda");
  }
  return [data];
}

function rowsFromExecute(result) {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.rows)) return result.rows;
  if (result && Array.isArray(result.records)) return result.records;
  if (result == null) return [];
  throw new Error("Неизвестный ответ database.execute: ожидался массив строк или объект с rows");
}

function field(row, name) {
  if (!row || typeof row !== "object") return null;
  if (Object.prototype.hasOwnProperty.call(row, name)) return row[name];
  const lower = name.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(row, lower)) return row[lower];
  const upper = name.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(row, upper)) return row[upper];
  return null;
}

function printUsage() {
  console.log("Использование:");
  console.log("  node scripts/backfill-stage-status-history.js --model-id <id1>,<id2>[,...]");
  console.log("  node scripts/backfill-stage-status-history.js --model-id <id1>,<id2> --no-approve");
  console.log("");
  console.log("Список model_id передаётся одним аргументом через запятую.");
  console.log("Без --no-approve скрипт показывает удаления и вставки и ждёт y/yes/д/да.");
}

function parseArgs(argv) {
  let modelIdArg = null;
  let noApprove = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--no-approve") {
      noApprove = true;
    } else if (arg === "--model-id" || arg.indexOf("--model-id=") === 0) {
      if (modelIdArg != null) {
        throw new Error("Флаг --model-id указан дважды");
      }
      if (arg.indexOf("--model-id=") === 0) {
        modelIdArg = arg.slice("--model-id=".length);
      } else {
        i += 1;
        if (i >= argv.length || !argv[i] || argv[i].indexOf("--") === 0) {
          throw new Error("После --model-id нужен список id через запятую");
        }
        modelIdArg = argv[i];
      }
    } else {
      throw new Error("Неизвестный аргумент: " + arg);
    }
  }
  if (help) {
    return { help: true, modelIds: [], noApprove: noApprove };
  }
  if (modelIdArg == null) {
    throw new Error("Нужен --model-id со списком id через запятую");
  }
  const seen = new Set();
  const modelIds = [];
  const duplicates = [];
  modelIdArg.split(",").forEach((part) => {
    const id = part.trim();
    if (!id) return;
    if (/\s/.test(id)) {
      throw new Error("model_id содержит пробел: " + id);
    }
    if (seen.has(id)) {
      duplicates.push(id);
      return;
    }
    seen.add(id);
    modelIds.push(id);
  });
  if (modelIds.length === 0) {
    throw new Error("Список model_id пуст");
  }
  return { help: false, modelIds: modelIds, noApprove: noApprove, duplicates: duplicates };
}

function printPlan(plans) {
  plans.forEach((plan) => {
    console.log("");
    console.log("Модель " + plan.modelId);
    if (plan.loadError) {
      console.log("  Загрузка не выполнена: " + plan.loadError);
      console.log("  Удаление и вставка для этой модели не готовятся.");
      return;
    }
    console.log("  Задач в расчёте: " + plan.taskCount);
    plan.warnings.forEach((warning) => console.log("  Предупреждение: " + warning));
    plan.errors.forEach((error) => console.error("  Ошибка: " + error));
    console.log("  DELETE model_stage_source WHERE model_id = " + plan.modelId);
    console.log("  DELETE model_status_source WHERE model_id = " + plan.modelId);
    console.log("  INSERT model_stage_source (" + plan.stages.length + "):");
    console.log("    stage | effective_from | effective_to");
    plan.stages.forEach((row) => {
      console.log("    " + [row.stage, row.effective_from, row.effective_to].join(" | "));
    });
    console.log("  INSERT model_status_source (" + plan.statuses.length + "):");
    console.log("    status | effective_from | effective_to");
    plan.statuses.forEach((row) => {
      console.log("    " + [row.status, row.effective_from, row.effective_to].join(" | "));
    });
  });
  console.log("");
}

function confirmWrite() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question("Записать эти изменения в БД? [y/n]: ", (answer) => {
      rl.close();
      const text = String(answer || "").trim().toLowerCase();
      resolve(text === "y" || text === "yes" || text === "д" || text === "да");
    });
  });
}

module.exports = {
  SHIFT_MS: SHIFT_MS,
  isBlank: isBlank,
  normalizeScalar: normalizeScalar,
  normalizeStage: normalizeStage,
  normalizeStatus: normalizeStatus,
  parseCamundaTime: parseCamundaTime,
  formatShifted: formatShifted,
  asList: asList,
  rowsFromExecute: rowsFromExecute,
  field: field,
  printUsage: printUsage,
  parseArgs: parseArgs,
  printPlan: printPlan,
  confirmWrite: confirmWrite,
};
