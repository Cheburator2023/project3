// Utilities to enrich artefacts payload with defaults on creation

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
 * @param {string} [params.parentModelId] - PARENT_MODEL_ID when creating a new version
 * @returns {Promise<Array>} - resulting artefacts array with defaults applied
 */
/**
 * Active realization that already holds a value.
 * artefact.copy leaves the parent value active, and that value must not be
 * replaced by the boolean default. copyAsTaskDefaults also opens an empty
 * placeholder (NULL value); that placeholder is not a parent value.
 */
const hasActiveRealization = async (db, modelId, artefactId) => {
  const res = await db.execute({
    sql: `SELECT ARTEFACT_REALIZATION_ID
          FROM ARTEFACT_REALIZATIONS
          WHERE MODEL_ID = :model_id
            AND ARTEFACT_ID = :artefact_id
            AND EFFECTIVE_TO = TO_TIMESTAMP('9999-12-3123:59:59','YYYY-MM-DDHH24:MI:SS')
            AND (
              ARTEFACT_STRING_VALUE IS NOT NULL
              OR ARTEFACT_VALUE_ID IS NOT NULL
            )`,
    args: { model_id: modelId, artefact_id: artefactId },
  });
  return (res?.rows?.length ?? 0) > 0;
};

const applyCreationDefaults = async ({ db, modelId, artefacts, parentModelId }) => {
  const result = Array.isArray(artefacts) ? [...artefacts] : [];

  try {
    for (const techLabel of BOOLEAN_DEFAULT_TECH_LABELS) {
      const artefactIdRes = await db.integration.artefactId(techLabel);
      const artefactId = artefactIdRes?.rows?.[0]?.ARTEFACT_ID;

      if (!artefactId) continue;

      const alreadyProvided = result.some(
        (a) => Number(a?.ARTEFACT_ID) === Number(artefactId) || a?.ARTEFACT_TECH_LABEL === techLabel
      );

      const copiedFromParent = parentModelId
        ? await hasActiveRealization(db, modelId, artefactId)
        : false;

      if (!alreadyProvided && !copiedFromParent) {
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


