// Navigator pane (TEST-PLAN §6.2, TC-HP-012): navigates its own frame after one second. The host
// must stop the pane ("the pane navigated away") and never post a second dp:init.
const target = typeof dash.props.target === 'string' ? dash.props.target : 'https://example.org/';

setTimeout(() => {
  location.href = target;
}, 1000);
