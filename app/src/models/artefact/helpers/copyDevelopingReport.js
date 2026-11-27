const LEGACY_DEVELOPING_REPORT_ID = 44
const DEVELOPING_REPORT_ID = 249

const isFilledFile = (value) => {
  if (value === null || value === undefined) return false
  const text = String(value).trim()
  if (!text) return false
  return text.toLowerCase() !== 'отсутствует'
}

const sameArtefact = (artefactId, expectedId) => Number(artefactId) === expectedId

/**
 * Старые диаграммы пишут файл отчёта в analize_text_about_developing (44).
 * Актуальный отчёт — developing_report (249). Если 249 пустой, кладём туда тот же файл.
 */
const legacyReportToCopy = (artefacts) => {
  const source = artefacts.find(
    (artefact) =>
      sameArtefact(artefact.ARTEFACT_ID, LEGACY_DEVELOPING_REPORT_ID) &&
      isFilledFile(artefact.ARTEFACT_STRING_VALUE)
  )
  if (!source) return null

  const reportInBatch = artefacts.find((artefact) =>
    sameArtefact(artefact.ARTEFACT_ID, DEVELOPING_REPORT_ID)
  )
  if (reportInBatch && isFilledFile(reportInBatch.ARTEFACT_STRING_VALUE)) return null

  return source
}

const reportRowValue = (row) =>
  row?.ARTEFACT_STRING_VALUE ?? row?.artefact_string_value

module.exports = {
  DEVELOPING_REPORT_ID,
  isFilledFile,
  legacyReportToCopy,
  reportRowValue,
}
