const { model_status, status } = require("../constants");

const {
  formatCustomerDeptInfo,
} = require("../../card/helpers/businessCustomerDepartamentFormatter");

const getModelArtefactsLink = ({ ROOT_MODEL_ID, MODEL_VERSION }) => {
  const interface_url = process.env.INTERFACE_URL || "";

  return `${interface_url}model/${ROOT_MODEL_ID}/${MODEL_VERSION}/artefact`;
};

const getLastImplementationStatus = (activeStatuses) => {
  const activeStatusesList = activeStatuses?.split(";");

  if (activeStatusesList?.includes(model_status.removed_from_operation)) {
    return model_status.removed_from_operation;
  }

  if (activeStatusesList?.includes(model_status.developed_not_implemented)) {
    return model_status.developed_not_implemented;
  }

  return activeStatusesList?.[0];
};

const determineLifecycleStageToImplemented = (businessStatus, modelStatus) => {
  switch (businessStatus) {
    case "fast_model_process":
      if (
        modelStatus === model_status.implemented_in_pim ||
        modelStatus === model_status.validated_outside_pim ||
        modelStatus === model_status.implemented_outside_pim
      ) {
        return status.validation;
      }
      break;

    case "model":
      if (
        modelStatus === model_status.validated_outside_pim ||
        modelStatus === model_status.implemented_outside_pim
      ) {
        return status.validation;
      }
      break;

    case "inegration_model":
      if (
        modelStatus === model_status.validated_outside_pim ||
        modelStatus === model_status.implemented_outside_pim
      ) {
        return status.validation;
      }
      break;

    case "test_preprod_transfer_prod":
      if (
        modelStatus === model_status.implemented_in_pim ||
        modelStatus === model_status.validated_in_pim
      ) {
        return status.validation;
      }
      break;

    default:
      return businessStatus;
  }

  return businessStatus;
};

const getModelStatus = (modelStatus, modelStatusImplementation) => {
  const lastImplementationStatus = getLastImplementationStatus(
    modelStatusImplementation
  );

  const updateModesStatus = determineLifecycleStageToImplemented(
    modelStatus,
    lastImplementationStatus
  );

  switch (lastImplementationStatus) {
    case model_status.developed_not_implemented:
      return "developed_not_implemented";
    case model_status.removed_from_operation:
      return "removal";
    default:
      return updateModesStatus;
  }
};

const formatModelsResult = ({ rows }) =>
  rows.map((row) => ({
    ...row,
    ROOT_MODEL_ID: +row.ROOT_MODEL_ID,
    MODEL_VERSION: +row.MODEL_VERSION,
    MODEL_STATUS_IMPLEMENTATION: row.NEW_MODEL_STATUS || getLastImplementationStatus(
      row.MODEL_STATUS_IMPLEMENTATION
    ),
    MODEL_STATUS: (row.NEW_MODEL_STAGE || row.NEW_MODEL_STATUS) ? row.NEW_MODEL_STAGE : getModelStatus(
      row.MODEL_STATUS,
      row.MODEL_STATUS_IMPLEMENTATION
    ),
    MODEL_ARTEFACTS_LINK: getModelArtefactsLink(row),
    MODEL_CUSTOMER_DEPT_INFO: formatCustomerDeptInfo(row.MODEL_CUSTOMER_DEPT_INFO)
  }));

const toNumber = (value) => Number(value) || 0;

const formatModelsDepartmentsResult = ({ rows }) => {
  return rows.map(
    ({
      DEPARTMENT_NAME,
      INITIALIZATION,
      DATA,
      DATA_SEARCH,
      DATA_PILOT,
      DATA_BUILD,
      MODEL,
      MODEL_VALIDATION,
      INTEGRATION,
      INTEGRATION_DATAMART,
      INTEGRATION_ENV_CONF,
      INTEGRATION_TEST,
      INTEGRATION_USER,
      INTEGRATION_PROD,
      MONITORING,
      MONITORING_AUTO_CORRECT,
      VALIDATION,
      REMOVAL,
    }) => {
      const DATA_SUM =
        toNumber(DATA) +
        toNumber(DATA_SEARCH) +
        toNumber(DATA_PILOT) +
        toNumber(DATA_BUILD);
      const DEVELOPMENT_SUM = toNumber(MODEL) + toNumber(MODEL_VALIDATION);
      const EXPLUATATION_SUM =
        toNumber(MONITORING) +
        toNumber(MONITORING_AUTO_CORRECT) +
        toNumber(VALIDATION);
      const INTEGRATION_SUM =
        toNumber(INTEGRATION) +
        toNumber(INTEGRATION_DATAMART) +
        toNumber(INTEGRATION_ENV_CONF) +
        toNumber(INTEGRATION_TEST) +
        toNumber(INTEGRATION_USER) +
        toNumber(INTEGRATION_PROD);

      return {
        NAME: DEPARTMENT_NAME,
        MODELS_COUNT:
          toNumber(INITIALIZATION) +
          DATA_SUM +
          DEVELOPMENT_SUM +
          INTEGRATION_SUM +
          EXPLUATATION_SUM,
        DATA: DATA_SUM,
        DEVELOPMENT: DEVELOPMENT_SUM,
        INTEGRATION: INTEGRATION_SUM,
        EXPLUATATION: EXPLUATATION_SUM,
        INITIALIZATION: toNumber(INITIALIZATION),
        REMOVAL: toNumber(REMOVAL),
      };
    }
  );
};

// Эталонный справочник «Стрим-исполнитель»: ровно 5 стримов в фиксированном порядке
const STREAM_NAMES = [
  "Моделирование РБ",
  "Разработка моделей для КМБ и КСБ",
  "Моделирование RnD",
  "AI-модели партнерств",
  "Финансовое моделирование",
];

// Старые (расформированные) управления и стримы => актуальные стримы.
// Защита от расхождений справочника между средами; после фильтра актуальных
// реализаций в SQL рабочий путь — только «Модели партнерств и платформы больших данных».
const LEGACY_DEPARTMENT_STREAMS = {
  "Управление моделирования РБ": "Моделирование РБ",
  "Управление моделирования КИБ и СМБ": "Разработка моделей для КМБ и КСБ",
  "Управление моделирования партнерств и ИТ-процессов": "AI-модели партнерств",
  "Модели партнерств и платформы больших данных": "AI-модели партнерств",
  "Управление перспективных алгоритмов машинного обучения": "Моделирование RnD",
  "Управление процессных и финансовых моделей": "Моделирование RnD",
};

const STREAM_STAGE_KEYS = [
  "MODELS_COUNT",
  "INITIALIZATION",
  "DATA",
  "DEVELOPMENT",
  "INTEGRATION",
  "EXPLUATATION",
  "REMOVAL",
];

// Приводит названия стримов к эталонному справочнику и суммирует показатели
const mappingDevDepartmentsToStreams = (modelDepartments) => {
  const totals = STREAM_NAMES.reduce((acc, streamName) => {
    acc[streamName] = STREAM_STAGE_KEYS.reduce((stages, key) => {
      stages[key] = 0;
      return stages;
    }, {});
    return acc;
  }, {});

  modelDepartments.forEach(({ NAME, ...stages }) => {
    const streamName = LEGACY_DEPARTMENT_STREAMS[NAME] || NAME;
    const streamTotals = totals[streamName];

    if (!streamTotals) {
      (console.sys || console.warn)(
        "REPORT",
        `[WARNING] Unknown stream name "${NAME}" skipped in models report`
      );
      return;
    }

    STREAM_STAGE_KEYS.forEach((key) => {
      streamTotals[key] += toNumber(stages[key]);
    });
  });

  return STREAM_NAMES.map((streamName) => ({
    NAME: `Стрим ${streamName}`,
    ...totals[streamName],
  }));
};

module.exports = {
  mappingDevDepartmentsToStreams,
  formatModelsDepartmentsResult,
  formatModelsResult,
};
