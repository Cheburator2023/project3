const sql = `
    UPDATE
        ARTEFACT_REALIZATIONS
    SET
        EFFECTIVE_TO = current_timestamp(0)
    WHERE
        ARTEFACT_ID = ANY (:ARTEFACT_IDS)
    AND
        MODEL_ID = :MODEL_ID
    AND
        EFFECTIVE_TO = TO_TIMESTAMP('9999-12-3123:59:59', 'YYYY-MM-DDHH24:MI:SS')
`

module.exports = sql
