function log(level, message, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    service: 'api-gateway',
    level,
    message,
    ...meta,
  };
  console.log(JSON.stringify(entry));
}

module.exports = { log };
