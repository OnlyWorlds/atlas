// The suite's own page, a tool of the test build's (tools.rs, `planted`): it reads the open world as a tool does,
// and again whenever the shell says there is another answer. The suite does the rest from outside.
const read = async () => {
  const a = await window.owHost.world();
  window.given = a;
  document.querySelector('h1').textContent = a.state === 'open' ? a.name : a.state;
};
window.owHost.onLook(read);
void read();
