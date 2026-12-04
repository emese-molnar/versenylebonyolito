// valós idejű frissítés (SSE), változáskor értesíti a feliratkozott klienseket
const subscribers = new Map(); // tournamentId -> Set<res>

function subscribe(tournamentId, req, res) {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
    });
    res.write('retry: 5000\n\n');

    const key = String(tournamentId);
    if (!subscribers.has(key)) subscribers.set(key, new Set());
    subscribers.get(key).add(res);

    // életjel, hogy a proxy ne bontsa a kapcsolatot
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);

    req.on('close', () => {
        clearInterval(heartbeat);
        subscribers.get(key)?.delete(res);
    });
}

function notify(tournamentId) {
    const set = subscribers.get(String(tournamentId));
    if (!set) return;
    const payload = `event: update\ndata: ${JSON.stringify({ tournamentId: Number(tournamentId), at: Date.now() })}\n\n`;
    for (const res of set) res.write(payload);
}

module.exports = { subscribe, notify };
