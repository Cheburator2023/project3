-- COMMON-212 выполняется автоматически миграцией 044 в mrms-backend.
-- Проверка до и после запуска. Ожидаются 17 моделей, по одному активному
-- значению справочника и после запуска по одной корректной открытой записи.
WITH targets(model_id) AS (VALUES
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
), dictionary AS (
    SELECT artefact_value_id, artefact_value FROM sumd.artefact_values
    WHERE artefact_id = 7 AND artefact_value = 'AI-модели партнерств' AND is_active_flg = '1'
)
SELECT t.model_id, m.model_id IS NOT NULL AS model_exists,
       (SELECT count(*) FROM dictionary) AS dictionary_matches,
       count(r.model_id) AS open_rows,
       count(r.model_id) FILTER (WHERE (r.artefact_value_id, r.artefact_string_value)
           IN (SELECT artefact_value_id, artefact_value FROM dictionary)) AS correct_rows
FROM targets t
LEFT JOIN sumd.models m ON m.model_id = t.model_id
LEFT JOIN sumd.artefact_realizations r
       ON r.model_id = t.model_id AND r.artefact_id = 7
      AND r.effective_to = timestamp '9999-12-31 23:59:59'
GROUP BY t.model_id, m.model_id
ORDER BY t.model_id;
