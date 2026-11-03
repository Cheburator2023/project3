// Utilities to enrich artefacts payload with defaults on creation

// Boolean-артефакты (тип BOOLEAN=6, хранение строкой 'true'/'false' без словаря
// ARTEFACT_VALUES): для новых моделей дефолт 'false' («Нет») — тикет T2, ревью Т1 п.3.
const BOOLEAN_DEFAULT_TECH_LABELS = ['digital_assistant', 'personal_data_flg'];

/**
 * Ensures default artefact values are present for model creation.
 * Applies:
 *  - boolean artefacts from BOOLEAN_DEFAULT_TECH_LABELS, if missing => ARTEFACT_STRING_VALUE 'false' («Нет»);
 *  - if 'rfd' is missing => set to 'Нет' (dictionary value).
 *
 * @param {Object} params
 * @param {Object} params.db - db models container (context.db)
 * @param {string} params.modelId - MODEL_ID of the new model
 * @param {Array} params.artefacts - incoming ARTEFACTS payload (may be mutated)
 * @returns {Promise<Array>} - resulting artefacts array with defaults applied
 */
const applyCreationDefaults = async ({ db, modelId, artefacts }) => {
  const result = Array.isArray(artefacts) ? [...artefacts] : [];

  try {
    // Boolean artefacts: default is the string 'false', not ARTEFACT_VALUE_ID
    // (BooleanInput works with 'true'/'false' — ревью Т1 п.3)
    for (const techLabel of BOOLEAN_DEFAULT_TECH_LABELS) {
      const artefactIdRes = await db.integration.artefactId(techLabel);
      const artefactId = artefactIdRes?.rows?.[0]?.ARTEFACT_ID;

      if (!artefactId) continue;

      const alreadyProvided = result.some(
        (a) => a?.ARTEFACT_ID === artefactId || a?.ARTEFACT_TECH_LABEL === techLabel
      );

      if (!alreadyProvided) {
        result.push({
          MODEL_ID: modelId,
          ARTEFACT_ID: artefactId,
          ARTEFACT_VALUE_ID: null,
          ARTEFACT_STRING_VALUE: 'false',
        });
      }
    }

    // Resolve artefact id by tech label
    const artefactIdRes = await db.integration.artefactId('rfd');
    const artefactId = artefactIdRes?.rows?.[0]?.ARTEFACT_ID;

    if (artefactId) {
      const alreadyProvided = result.some(
        (a) => a?.ARTEFACT_ID === artefactId || a?.ARTEFACT_TECH_LABEL === 'rfd'
      );

      if (!alreadyProvided) {
        const valueRow = await db.artefact.getArtefactValueIdByValue({
          artefactId,
          value: 'Нет',
        });

        result.push({
          MODEL_ID: modelId,
          ARTEFACT_ID: artefactId,
          ARTEFACT_VALUE_ID: valueRow?.ARTEFACT_VALUE_ID || null,
          ARTEFACT_STRING_VALUE: valueRow ? null : 'Нет',
        });
      }
    }
  } catch (e) {
    // Non-fatal: if lookups fail, skip defaulting
    console.warn('applyCreationDefaults failed:', e?.message || e);
  }

  return result;
};

module.exports = { applyCreationDefaults };


