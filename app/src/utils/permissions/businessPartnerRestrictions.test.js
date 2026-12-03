/**
 * юнит-тесты ограничений редактирования артефактов
 * для Бизнес-партнера (mipm/mipm_lead/mipm_stream).
 *
 * Запуск: npm test (node --test, без внешних зависимостей — в backend/app нет jest).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const {
  RESTRICTED_MIPM_ARTEFACT_LABELS,
  BUSINESS_PARTNER_GROUPS,
  isBusinessPartner,
  isRestrictedForBusinessPartner,
} = require('./businessPartnerRestrictions');

const COMMON_148_LABELS = ['digital_assistant', 'personal_data_flg'];

describe('digital_assistant / personal_data_flg в списке ограничений', () => {
  test('оба лейбла присутствуют в RESTRICTED_MIPM_ARTEFACT_LABELS', () => {
    for (const label of COMMON_148_LABELS) {
      assert.ok(
        RESTRICTED_MIPM_ARTEFACT_LABELS.includes(label),
        `${label} должен быть в RESTRICTED_MIPM_ARTEFACT_LABELS`
      );
    }
  });

  for (const group of ['mipm', 'mipm_lead', 'mipm_stream']) {
    for (const label of COMMON_148_LABELS) {
      test(`isRestrictedForBusinessPartner: ${group} + ${label} → true`, () => {
        assert.equal(
          isRestrictedForBusinessPartner({ groups: [group] }, label),
          true
        );
      });
    }
  }

  for (const group of ['ds', 'ds_lead']) {
    for (const label of COMMON_148_LABELS) {
      test(`isRestrictedForBusinessPartner: ${group} + ${label} → false`, () => {
        assert.equal(
          isRestrictedForBusinessPartner({ groups: [group] }, label),
          false
        );
      });
    }
  }

  test('пользователь без групп / без объекта не ограничивается', () => {
    for (const label of COMMON_148_LABELS) {
      assert.equal(isRestrictedForBusinessPartner({}, label), false);
      assert.equal(isRestrictedForBusinessPartner(null, label), false);
      assert.equal(isRestrictedForBusinessPartner({ groups: [] }, label), false);
    }
  });

  test('лейблы вне списка не ограничиваются даже для Бизнес-партнера', () => {
    assert.equal(
      isRestrictedForBusinessPartner({ groups: ['mipm'] }, 'model_name'),
      false
    );
  });

  test('BUSINESS_PARTNER_GROUPS содержит mipm/mipm_lead/mipm_stream', () => {
    for (const group of ['mipm', 'mipm_lead', 'mipm_stream']) {
      assert.ok(BUSINESS_PARTNER_GROUPS.includes(group));
      assert.equal(isBusinessPartner({ groups: [group] }), true);
    }
    assert.equal(isBusinessPartner({ groups: ['ds_lead'] }), false);
    assert.equal(isBusinessPartner({ groups: ['ds'] }), false);
  });
});
