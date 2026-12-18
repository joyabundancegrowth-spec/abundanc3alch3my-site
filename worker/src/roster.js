export function emptyRoster() {
  return { committed: [], reserved: [] };
}

export function rosterSnapshot(state, cap) {
  const committed = state.committed.length;
  const reserved = state.reserved.length;
  return {
    seatCap: cap,
    seatsTaken: committed + reserved,
    seatsReserved: reserved,
    seatsRemaining: Math.max(0, cap - committed - reserved),
  };
}

export function reserveSeat(state, token, cap) {
  const next = { committed: [...state.committed], reserved: [...state.reserved] };
  if (next.committed.includes(token) || next.reserved.includes(token)) {
    return { state: next, ok: true, already: true };
  }
  if (next.committed.length + next.reserved.length >= cap) {
    return { state, ok: false, full: true };
  }
  next.reserved.push(token);
  return { state: next, ok: true };
}

export function commitSeat(state, token) {
  const next = { committed: [...state.committed], reserved: [...state.reserved] };
  if (next.committed.includes(token)) return { state: next, ok: true, already: true };
  const index = next.reserved.indexOf(token);
  if (index === -1) return { state, ok: false, missing: true };
  next.reserved.splice(index, 1);
  next.committed.push(token);
  return { state: next, ok: true };
}

export function releaseSeat(state, token) {
  if (state.committed.includes(token)) return { state, ok: false, committed: true };
  return {
    state: { committed: [...state.committed], reserved: state.reserved.filter((item) => item !== token) },
    ok: true,
  };
}

export function holdsSeat(state, token) {
  return state.committed.includes(token) || state.reserved.includes(token);
}
