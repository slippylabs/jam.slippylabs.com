// Crowns and the locker, kept in SQLite (better-sqlite3: synchronous, so every
// check-and-spend below is one transaction that nothing can interleave with).
//
//   players(user, crowns, wins, equipped)   one row per account or guest that ever won
//   owned(user, item)                       what each has bought
//   wins(race, user, at, course)            the payout ledger: one crown per race, ever
//
// A user is an SSO account name, or 'guest:<24 hex>' for a browser that is not signed in. A guest who
// signs in can bring everything into the account (mergeGuest): guests start with nothing and can only
// win crowns, so all a guest holds was earned and nothing can be minted by merging.
//
//   const st = openStore(path)
//   st.me(user) / st.buy(user, item) / st.equip(user, slot, item) / st.payWin(user, race, course)
//   st.guestOffer(guest) / st.mergeGuest(guest, user)

import Database from 'better-sqlite3';
import { ITEM, SLOTS, EMPTY_LOOK, cleanLook } from '../js/shared/cosmetics.js';

export class StoreError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

export function openStore(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 2000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      user TEXT PRIMARY KEY, crowns INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
      equipped TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS owned (user TEXT NOT NULL, item TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, item));
    CREATE TABLE IF NOT EXISTS wins (race TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL, course TEXT);
    CREATE TABLE IF NOT EXISTS merged (guest TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  const now = () => Math.floor(Date.now() / 1000);
  const q = {
    get: db.prepare('SELECT * FROM players WHERE user = ?'),
    ensure: db.prepare('INSERT OR IGNORE INTO players (user, created, seen) VALUES (?, ?, ?)'),
    owned: db.prepare('SELECT item FROM owned WHERE user = ? ORDER BY at, item'),
    has: db.prepare('SELECT 1 FROM owned WHERE user = ? AND item = ?'),
    own: db.prepare('INSERT INTO owned (user, item, at) VALUES (?, ?, ?)'),
    spend: db.prepare('UPDATE players SET crowns = crowns - ?, seen = ? WHERE user = ? AND crowns >= ?'),
    equip: db.prepare('UPDATE players SET equipped = ?, seen = ? WHERE user = ?'),
    win: db.prepare('INSERT OR IGNORE INTO wins (race, user, at, course) VALUES (?, ?, ?, ?)'),
    credit: db.prepare('UPDATE players SET crowns = crowns + ?, wins = wins + ?, seen = ? WHERE user = ?'),
    dropOwned: db.prepare('DELETE FROM owned WHERE user = ?'),
    dropPlayer: db.prepare('DELETE FROM players WHERE user = ?'),
    moveWins: db.prepare('UPDATE wins SET user = ? WHERE user = ?'),
    touch: db.prepare('UPDATE players SET seen = ? WHERE user = ?'),
    mergedTo: db.prepare('SELECT user FROM merged WHERE guest = ?'),
    markMerged: db.prepare('INSERT OR REPLACE INTO merged (guest, user, at) VALUES (?, ?, ?)'),
    oldGuests: db.prepare("SELECT user FROM players WHERE user LIKE 'guest:%' AND seen < ?"),
  };

  const ownedOf = (user) => q.owned.all(user).map((r) => r.item);
  /**
   * A guest that was merged into an account IS that account from then on. A socket keeps the identity it
   * connected with, so a guest who signs in and merges mid-session would otherwise go on winning crowns for
   * a guest nobody can reach.
   */
  const resolve = (user) => (user.startsWith('guest:') ? q.mergedTo.get(user)?.user || user : user);
  function me(user) {
    const row = q.get.get(user);
    const owned = ownedOf(user);
    let eq = EMPTY_LOOK;
    try { eq = cleanLook(JSON.parse(row?.equipped || '{}'), owned); } catch { /* a bad row reads as nothing on */ }
    return { crowns: row?.crowns ?? 0, wins: row?.wins ?? 0, owned, equipped: eq };
  }
  /** What a look this user may wear right now (owned items only). */
  const lookOf = (user) => me(resolve(user)).equipped;

  const buy = db.transaction((user, item) => {
    const it = ITEM[item];
    if (!it) throw new StoreError('No such item', 404);
    q.ensure.run(user, now(), now());
    if (q.has.get(user, item)) throw new StoreError('You already have that', 409);
    if (q.spend.run(it.price, now(), user, it.price).changes !== 1) throw new StoreError(`That costs ${it.price} crown${it.price === 1 ? '' : 's'}`, 402);
    q.own.run(user, item, now());
    // A new thing goes straight on.
    const m = me(user);
    q.equip.run(JSON.stringify({ ...m.equipped, [it.slot]: item }), now(), user);
    return me(user);
  });

  const equip = db.transaction((user, slot, item) => {
    if (!SLOTS.includes(slot)) throw new StoreError('No such slot');
    if (item !== null) {
      const it = ITEM[item];
      if (!it || it.slot !== slot) throw new StoreError('That does not go there');
      if (!q.has.get(user, item)) throw new StoreError('You do not have that', 403);
    }
    q.ensure.run(user, now(), now());
    const m = me(user);
    q.equip.run(JSON.stringify({ ...m.equipped, [slot]: item }), now(), user);
    return me(user);
  });

  /** One crown for winning race `race` (a key unique to that race). Paying the same race twice pays nothing. */
  const payWin = db.transaction((who, race, course) => {
    const user = resolve(who);
    if (q.win.run(race, user, now(), course ?? null).changes !== 1) return null;
    q.ensure.run(user, now(), now());
    q.credit.run(1, 1, now(), user);
    return me(user);
  });

  /** What a guest would bring into an account; null if nothing. */
  function guestOffer(guest) {
    const m = me(guest);
    return m.crowns || m.owned.length || m.wins ? { crowns: m.crowns, wins: m.wins, items: m.owned } : null;
  }

  /**
   * Bring a guest's crowns, wins and items into an account, and delete the guest. An item both already
   * own is refunded at its price instead, so nothing is lost and nothing is doubled.
   */
  const mergeGuest = db.transaction((guest, user) => {
    if (!guest.startsWith('guest:') || user.startsWith('guest:')) throw new StoreError('Only a guest merges into an account');
    const g = me(guest);
    q.ensure.run(user, now(), now());
    let refund = 0, items = 0;
    for (const item of g.owned) {
      if (q.has.get(user, item)) refund += ITEM[item]?.price ?? 0;
      else { q.own.run(user, item, now()); items++; }
    }
    q.credit.run(g.crowns + refund, g.wins, now(), user);
    q.moveWins.run(user, guest);
    q.dropOwned.run(guest);
    q.dropPlayer.run(guest);
    q.markMerged.run(guest, user, now());
    return { crowns: g.crowns + refund, wins: g.wins, items, refund };
  });

  /** A visit: the guest's year starts again (the cookie's does too). */
  const touch = (user) => { q.touch.run(now(), user); };
  /** Guests nobody has played for `days` are deleted, with what they owned and their wins. */
  const purgeGuests = db.transaction((days = 365) => {
    const old = q.oldGuests.all(now() - days * 86400).map((r) => r.user);
    for (const u of old) { q.dropOwned.run(u); q.dropPlayer.run(u); db.prepare('DELETE FROM wins WHERE user = ?').run(u); }
    return old.length;
  });

  const wrap = (fn) => (...a) => fn(...a);
  return { me, lookOf, touch, resolve, purgeGuests: wrap(purgeGuests), buy: wrap(buy), equip: wrap(equip), payWin: wrap(payWin), guestOffer, mergeGuest: wrap(mergeGuest), db, close: () => db.close() };
}
