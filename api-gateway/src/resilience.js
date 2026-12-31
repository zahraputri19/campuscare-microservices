const axios = require('axios');
const { log } = require('./logger');

class CircuitBreaker {
  constructor(name, failureThreshold = 3, resetTimeoutMs = 15000) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this.failureCount = 0;
    this.state = 'CLOSED'; // CLOSED | OPEN | HALF_OPEN
    this.nextAttempt = 0;
  }

  canRequest() {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN' && Date.now() >= this.nextAttempt) {
      this.state = 'HALF_OPEN';
      log('warn', `Circuit breaker HALF_OPEN for ${this.name}`);
      return true;
    }
    return false;
  }

  onSuccess() {
    if (this.state !== 'CLOSED') {
      log('info', `Circuit breaker CLOSED for ${this.name}`);
    }
    this.failureCount = 0;
    this.state = 'CLOSED';
  }

  onFailure() {
    this.failureCount += 1;
    if (this.failureCount >= this.failureThreshold) {
      this.state = 'OPEN';
      this.nextAttempt = Date.now() + this.resetTimeoutMs;
      log('error', `Circuit breaker OPEN for ${this.name}`, {
        failureCount: this.failureCount,
        resetInMs: this.resetTimeoutMs,
      });
    }
  }
}

const breakers = {
  complaint: new CircuitBreaker('complaint-service'),
  resolution: new CircuitBreaker('resolution-service'),
};

async function callWithResilience(serviceName, config, requestId, retries = 2) {
  const breaker = breakers[serviceName];
  if (!breaker.canRequest()) {
    const err = new Error(`Service ${serviceName} sedang tidak tersedia (Circuit Breaker OPEN).`);
    err.status = 503;
    err.isCircuitOpen = true;
    throw err;
  }

  let lastError;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      const response = await axios({
        timeout: 4000,
        ...config,
        headers: {
          ...config.headers,
          'X-Request-Id': requestId,
        },
      });
      breaker.onSuccess();
      return response;
    } catch (err) {
      lastError = err;
      if (err.response && err.response.status >= 400 && err.response.status < 500) {
        breaker.onSuccess();
        throw err;
      }

      log('warn', `Retry attempt ${attempt}/${retries + 1} failed for ${serviceName}`, {
        requestId,
        error: err.message,
      });

      if (attempt <= retries) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  }

  breaker.onFailure();
  throw lastError;
}

function getBreakerStats() {
  return Object.fromEntries(
    Object.entries(breakers).map(([key, b]) => [
      key,
      { state: b.state, failureCount: b.failureCount },
    ])
  );
}

module.exports = { callWithResilience, getBreakerStats };