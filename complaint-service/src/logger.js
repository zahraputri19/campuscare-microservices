function log(level, message, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    service: 'complaint-service',
    level,
    message,
    ...meta,
  };
  console.log(JSON.stringify(entry));
}

module.exports = { log };