// A worker of the planted page's own: it asks for each address it is sent, and says what came of it.
onmessage = async (e) => postMessage(await Promise.all(e.data.map((a) => fetch(a).then(() => 'sent', () => 'refused'))));
