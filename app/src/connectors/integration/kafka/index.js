const connector = require('./connector')

class Kafka {

    message = (body, context = {}) => connector({
        path: `kafka/send-message`,
        body: JSON.stringify(
            body)
    }, context)

    issue = (key, alias, body, context = {}) => connector({
        path: `jira/${key}/${alias}/story/create`,
        body: JSON.stringify(body)
    }, context)

}

module.exports = Kafka