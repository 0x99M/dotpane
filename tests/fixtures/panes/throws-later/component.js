// Throws later (TEST-PLAN §6.2): an unhandled rejection after one second.
setTimeout(() => {
  void Promise.reject(new Error('fixture: rejected after 1 s'));
}, 1000);
