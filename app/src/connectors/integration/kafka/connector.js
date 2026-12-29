const {tracedFetch} = require("../../../utils/httpClient");
const tslgLogger = require('../../../utils/logger');

const kafkaHost = process.env.KAFKA_API

module.exports = ({
                      path,
                      method = 'GET',
                      body
                  }, context = {}) => {
    const actualMethod = body ? 'POST' : method;
    const requestId = context?.requestId || 'unknown';
    const startedAt = Date.now();

    tslgLogger.log('info', `Kafka request: ${actualMethod} ${kafkaHost}${path}`, 'Запрос Kafka response', null, {
        system: 'Kafka',
        path,
        method: actualMethod,
        declaredMethod: method,
        hasBody: !!body,
        requestId,
        modelId: context?.modelId,
        taskId: context?.taskId,
    });

    const headers = {}
    headers['Content-Type'] = 'application/json'

    // Используем tracedFetch вместо fetch
    return tracedFetch(
        `${kafkaHost}${path}`,
        {
            method: actualMethod,
            headers,
            body
        }
    )
        .then(data => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('info', `Kafka response: ${data.status}`, 'Ответ Kafka response', null, {
                system: 'Kafka',
                path,
                method: actualMethod,
                status: data.status,
                requestId,
                durationMs,
            });

            if (data.status === 200) return data.json()

            tslgLogger.warn('Kafka non-200 response', 'ПредупреждениеKafka', null, {
                system: 'Kafka',
                path,
                method: actualMethod,
                status: data.status,
                statusText: data.statusText,
                requestId,
                durationMs,
            });

            const error = new Error(data.statusText)
            error.status = data.status
            error.system = 'Kafka'

            if (process.env.NODE_ENV !== 'production') {
                tslgLogger.debug(`Kafka error: ${data.statusText} - ${error.message}`,
                    'Отладка',{
                        system: 'Kafka',
                        path,
                        method: actualMethod,
                        status: data.status,
                        error: error.message
                    });
            }

            throw error
        })
        .catch(error => {
            const durationMs = Date.now() - startedAt;
            if (process.env.NODE_ENV !== 'production') {
                tslgLogger.debug(`Kafka unexpected error: ${error.message}`,
                    'Отладка', {
                        system: 'Kafka',
                        path,
                        method: actualMethod,
                        error: error.message
                    });
            }
            tslgLogger.error('Kafka request failed', 'ОшибкаKafka', error, {
                system: 'Kafka',
                path,
                method: actualMethod,
                requestId,
                status: error.status,
                durationMs,
                errorCode: error.code,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            throw error
        })
}