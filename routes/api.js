// REST API végpontok (a logika a services/ mappában)
const express = require('express');
const db = require('../db');
const realtime = require('../realtime');
const auth = require('../services/authService');
const tournaments = require('../services/tournamentService');
const engine = require('../services/engine');
const state = require('../services/stateService');
const { requireUser } = require('../middleware/auth');

const router = express.Router();
const id = (req, name = 'id') => Number(req.params[name]);

// felhasználók
router.post('/auth/register', async (req, res) => res.status(201).json(await auth.register(req.body || {})));
router.post('/auth/login', async (req, res) => res.json(await auth.login(req.body || {}, req.ip)));
router.get('/auth/me', requireUser, (req, res) => res.json({ user: req.user }));
router.get('/users/:username', async (req, res) => res.json(await state.getProfile(req.params.username, req.user)));

// saját fiók (GDPR)
router.put('/auth/me', requireUser, async (req, res) => res.json(await auth.updateMe(req.user, req.body || {})));
router.put('/auth/me/password', requireUser, async (req, res) => { await auth.changePassword(req.user, req.body || {}); res.json({ ok: true }); });
router.get('/auth/me/export', requireUser, async (req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="adataim.json"');
    res.json(await auth.exportMe(req.user));
});
router.delete('/auth/me', requireUser, async (req, res) => {
    const { tournaments: affected } = await auth.deleteMe(req.user, req.body || {});
    affected.forEach(tid => realtime.notify(tid));
    res.json({ ok: true });
});

// formátumok
router.get('/formats', async (req, res) => res.json(await db.query('SELECT * FROM tournament_formats ORDER BY format_id')));

// versenyek
router.get('/tournaments', async (req, res) => res.json(await tournaments.listTournaments(req.query.scope, req.user)));
router.post('/tournaments', requireUser, async (req, res) => res.status(201).json(await tournaments.createTournament(req.user, req.body || {})));
router.get('/tournaments/:id', async (req, res) => res.json(await state.buildState(id(req), req.user)));
router.put('/tournaments/:id', requireUser, async (req, res) => { await tournaments.updateTournament(req.user, id(req), req.body || {}); res.json({ ok: true }); });
router.delete('/tournaments/:id', requireUser, async (req, res) => { await tournaments.deleteTournament(req.user, id(req)); res.json({ ok: true }); });
router.put('/tournaments/:id/registration', requireUser, async (req, res) => { await tournaments.setRegistration(req.user, id(req), !!(req.body || {}).open); res.json({ ok: true }); });

// nevezések
router.post('/tournaments/:id/entries', requireUser, async (req, res) => res.status(201).json(await tournaments.addEntry(req.user, id(req), req.body || {})));
router.post('/tournaments/:id/join', requireUser, async (req, res) => res.status(201).json(await tournaments.joinTournament(req.user, id(req), req.body || {})));
router.delete('/tournaments/:id/entries/:entryId', requireUser, async (req, res) => { await tournaments.removeEntry(req.user, id(req), id(req, 'entryId')); res.json({ ok: true }); });
router.put('/tournaments/:id/entries/:entryId/seed', requireUser, async (req, res) => { await tournaments.setSeed(req.user, id(req), id(req, 'entryId'), (req.body || {}).seed_position); res.json({ ok: true }); });

// lebonyolítás
router.post('/tournaments/:id/draw', requireUser, async (req, res) => { await engine.generateDraw(req.user, id(req)); res.json(await state.buildState(id(req), req.user)); });
router.post('/tournaments/:id/next-round', requireUser, async (req, res) => { await engine.nextRound(req.user, id(req)); res.json(await state.buildState(id(req), req.user)); });
router.post('/tournaments/:id/playoff', requireUser, async (req, res) => { await engine.startPlayoff(req.user, id(req)); res.json(await state.buildState(id(req), req.user)); });
router.post('/tournaments/:id/close-rounds', requireUser, async (req, res) => { await engine.closeRounds(req.user, id(req)); res.json(await state.buildState(id(req), req.user)); });
router.post('/tournaments/:id/reset', requireUser, async (req, res) => { await engine.resetDraw(req.user, id(req)); res.json(await state.buildState(id(req), req.user)); });
router.post('/matches/:id/result', requireUser, async (req, res) => {
    const { tournament_id } = await engine.recordResult(req.user, id(req), req.body || {});
    res.json(await state.buildState(tournament_id, req.user));
});

// publikus nézet
router.get('/public/:code', async (req, res) => res.json(await state.buildPublicState(req.params.code, req.user)));
router.post('/public/:code/register', async (req, res) => res.status(201).json(await tournaments.publicRegister(req.params.code, req.body || {}, req.user)));
router.get('/tournaments/:id/events', (req, res) => realtime.subscribe(id(req), req, res));

module.exports = router;
