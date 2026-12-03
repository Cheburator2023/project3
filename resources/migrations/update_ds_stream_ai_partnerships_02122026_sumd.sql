-- Актуализация «Стрим-исполнитель» (artefact_id = 7) для списка моделей: значение «AI-модели партнерств».
-- Ручной запуск на целевой БД СУМ (sumd). Повторный запуск безопасен.
--
-- Проверка ДО:
--   SELECT artefact_value_id, artefact_value, is_active_flg
--   FROM sumd.artefact_values
--   WHERE artefact_id = 7 AND artefact_value = 'AI-модели партнерств';
--
--   SELECT ar.model_id, ar.artefact_string_value, ar.effective_from, ar.effective_to, ar.creator
--   FROM sumd.artefact_realizations ar
--   WHERE ar.artefact_id = 7
--     AND ar.model_id IN ( ...список моделей... )
--   ORDER BY ar.model_id, ar.effective_from;
--
-- Проверка ПОСЛЕ — те же запросы: у каждой модели одна активная запись
-- (effective_to = '9999-12-31 23:59:59') со значением «AI-модели партнерств», creator = 'system'.

BEGIN;

-- Закрытие текущих записей с иным значением
UPDATE sumd.artefact_realizations ar
SET effective_to = CURRENT_TIMESTAMP(0)
WHERE ar.artefact_id = 7
  AND ar.effective_to = to_timestamp('9999-12-31 23:59:59', 'YYYY-MM-DD HH24:MI:SS')
  AND COALESCE(ar.artefact_string_value, '') IS DISTINCT FROM 'AI-модели партнерств'
  AND ar.model_id IN (
  '15cb0169-bd8d-11f1-98c1-8aae75d98f65',
  '2a865947-bf2c-11f1-98c1-8aae75d98f65',
  '3d3d84f4-a0f8-11ef-b049-8215a604741b',
  '6ce7fe6c-bf2e-11f1-98c1-8aae75d98f65',
  '74acb74f-be60-11f1-98c1-8aae75d98f65',
  '752310e5-c151-11f1-98c1-8aae75d98f65',
  'c9d87e16-bd8e-11f1-98c1-8aae75d98f65',
  '46ea5d4c-c07f-11f1-98c1-8aae75d98f65',
  '47e75fea-ada9-11f1-9e82-da046c0c52d0',
  '7e51637a-c155-11f1-98c1-8aae75d98f65',
  '86439315-bcd4-11f1-98c1-8aae75d98f65',
  '895c2dd0-d9ba-11f1-9810-2667dfe6595f',
  '94bc2abd-bf29-11f1-98c1-8aae75d98f65',
  '9b4d42fe-c07e-11f1-98c1-8aae75d98f65',
  'a713ba26-d6ad-11f1-9810-2667dfe6595f',
  'ac18b38f-be5a-11f1-98c1-8aae75d98f65',
  'babb53c4-a2f2-11f1-9e82-da046c0c52d0'
);

-- Вставка новых записей со значением «AI-модели партнерств»
INSERT INTO sumd.artefact_realizations (
  model_id,
  artefact_id,
  artefact_value_id,
  artefact_string_value,
  creator
)
SELECT
  tm.model_id,
  7,
  tv.artefact_value_id,
  tv.artefact_value,
  'system'
FROM (
  VALUES
  ('15cb0169-bd8d-11f1-98c1-8aae75d98f65'),
  ('2a865947-bf2c-11f1-98c1-8aae75d98f65'),
  ('3d3d84f4-a0f8-11ef-b049-8215a604741b'),
  ('6ce7fe6c-bf2e-11f1-98c1-8aae75d98f65'),
  ('74acb74f-be60-11f1-98c1-8aae75d98f65'),
  ('752310e5-c151-11f1-98c1-8aae75d98f65'),
  ('c9d87e16-bd8e-11f1-98c1-8aae75d98f65'),
  ('46ea5d4c-c07f-11f1-98c1-8aae75d98f65'),
  ('47e75fea-ada9-11f1-9e82-da046c0c52d0'),
  ('7e51637a-c155-11f1-98c1-8aae75d98f65'),
  ('86439315-bcd4-11f1-98c1-8aae75d98f65'),
  ('895c2dd0-d9ba-11f1-9810-2667dfe6595f'),
  ('94bc2abd-bf29-11f1-98c1-8aae75d98f65'),
  ('9b4d42fe-c07e-11f1-98c1-8aae75d98f65'),
  ('a713ba26-d6ad-11f1-9810-2667dfe6595f'),
  ('ac18b38f-be5a-11f1-98c1-8aae75d98f65'),
  ('babb53c4-a2f2-11f1-9e82-da046c0c52d0')
) AS tm(model_id)
CROSS JOIN (
  SELECT artefact_value_id, artefact_value
  FROM sumd.artefact_values
  WHERE artefact_id = 7
    AND artefact_value = 'AI-модели партнерств'
  LIMIT 1
) tv
WHERE NOT EXISTS (
  SELECT 1
  FROM sumd.artefact_realizations ar
  WHERE ar.model_id = tm.model_id
    AND ar.artefact_id = 7
    AND ar.effective_to = to_timestamp('9999-12-31 23:59:59', 'YYYY-MM-DD HH24:MI:SS')
    AND ar.artefact_string_value = 'AI-модели партнерств'
);

COMMIT;

-- Откат (при необходимости, в одной транзакции):
-- 1) DELETE FROM sumd.artefact_realizations
--    WHERE artefact_id = 7
--      AND creator = 'system'
--      AND artefact_string_value = 'AI-модели партнерств'
--      AND model_id IN ( ...список моделей... )
--      AND effective_from >= '<время запуска>';
-- 2) UPDATE sumd.artefact_realizations
--    SET effective_to = to_timestamp('9999-12-31 23:59:59', 'YYYY-MM-DD HH24:MI:SS')
--    WHERE artefact_id = 7
--      AND model_id IN ( ...список моделей... )
--      AND effective_to = '<время запуска>';
