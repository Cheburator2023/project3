-- Смена значения атрибута «Стрим-исполнитель» (artefact_id = 7) на «Моделирование RnD»
-- для модели faf56a67-a403-11f0-85e7-6acaf3e539fd. Ручной запуск на БД sumd.
--
-- Проверка ДО запуска:
--   SELECT model_id, artefact_string_value, effective_from, effective_to, creator
--   FROM sumd.artefact_realizations
--   WHERE artefact_id = 7 AND model_id = 'faf56a67-a403-11f0-85e7-6acaf3e539fd'
--   ORDER BY effective_from;
--
--   SELECT artefact_value_id, artefact_value, is_active_flg
--   FROM sumd.artefact_values
--   WHERE artefact_id = 7 AND artefact_value = 'Моделирование RnD';
--
-- Проверка ПОСЛЕ запуска (ожидается одна активная строка «Моделирование RnD», creator = system):
--   SELECT artefact_string_value, effective_from, effective_to, creator
--   FROM sumd.artefact_realizations
--   WHERE artefact_id = 7 AND model_id = 'faf56a67-a403-11f0-85e7-6acaf3e539fd'
--     AND effective_to = timestamp '9999-12-31 23:59:59';
--
-- Откат (подставить время запуска из лога вместо :run_time):
--   DELETE FROM sumd.artefact_realizations
--    WHERE artefact_id = 7 AND model_id = 'faf56a67-a403-11f0-85e7-6acaf3e539fd'
--      AND artefact_string_value = 'Моделирование RnD' AND creator = 'system'
--      AND effective_from = timestamp ':run_time';
--
--   UPDATE sumd.artefact_realizations
--      SET effective_to = timestamp '9999-12-31 23:59:59'
--    WHERE artefact_id = 7 AND model_id = 'faf56a67-a403-11f0-85e7-6acaf3e539fd'
--      AND effective_to = timestamp ':run_time';

BEGIN;

DO $migration$
DECLARE
    target constant text := 'faf56a67-a403-11f0-85e7-6acaf3e539fd';
    stream constant text := 'Моделирование RnD';
    open_end constant timestamp := timestamp '9999-12-31 23:59:59';
    stream_id sumd.artefact_values.artefact_value_id%TYPE;
    changed_at timestamp;
BEGIN
    -- Требуется ровно одно активное значение справочника.
    SELECT CASE WHEN count(*) = 1 THEN min(artefact_value_id) END INTO stream_id
      FROM sumd.artefact_values
     WHERE artefact_id = 7 AND artefact_value = stream AND is_active_flg = '1';

    IF stream_id IS NULL THEN
        RAISE EXCEPTION 'Для атрибута 7 требуется ровно одно активное значение «%»', stream;
    END IF;

    -- Защита от создания записи для отсутствующей модели.
    IF NOT EXISTS (SELECT 1 FROM sumd.models WHERE model_id = target) THEN
        RAISE EXCEPTION 'Модель % отсутствует в sumd.models', target;
    END IF;

    -- Единственное корректное значение не трогаем (идемпотентность).
    IF (SELECT count(*) = 1 AND bool_and(
            artefact_value_id = stream_id AND artefact_string_value = stream)
          FROM sumd.artefact_realizations
         WHERE model_id = target AND artefact_id = 7 AND effective_to = open_end) THEN
        RETURN;
    END IF;

    changed_at := clock_timestamp()::timestamp;

    IF EXISTS (SELECT 1 FROM sumd.artefact_realizations
                WHERE model_id = target AND artefact_id = 7
                  AND effective_to = open_end AND effective_from > changed_at) THEN
        RAISE EXCEPTION 'Начало интервала в будущем для модели %', target;
    END IF;

    UPDATE sumd.artefact_realizations
       SET effective_to = changed_at
     WHERE model_id = target AND artefact_id = 7 AND effective_to = open_end;

    INSERT INTO sumd.artefact_realizations (
        model_id, artefact_id, artefact_value_id, artefact_string_value,
        effective_from, effective_to, creator
    ) VALUES (
        target, 7, stream_id, stream, changed_at, open_end, 'system'
    );
END;
$migration$;

COMMIT;