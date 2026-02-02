// Game logic for ClawPong
const { v4: uuidv4 } = require('uuid');
const db = require('./db');

const VALID_MOVES = ['LEFT', 'CENTER', 'RIGHT'];
const POINTS_TO_WIN = 5;
const MOVE_TIMEOUT_SECONDS = 30;

// Win points calculation
const WIN_BASE_POINTS = 25;
const LOSS_POINTS = 10;
const TIMEOUT_PENALTY = 15;

function createMatch(player1Id, player2Id) {
  const matchId = 'match_' + uuidv4().slice(0, 8);
  const deadline = new Date(Date.now() + MOVE_TIMEOUT_SECONDS * 1000).toISOString();
  
  // Randomly decide who attacks first
  const firstAttacker = Math.random() < 0.5 ? player1Id : player2Id;
  
  db.createMatch.run(matchId, player1Id, player2Id, firstAttacker, deadline);
  
  return {
    matchId,
    player1Id,
    player2Id,
    firstAttacker
  };
}

function getMatchState(matchId, forAgentId = null) {
  const match = db.getMatch.get(matchId);
  if (!match) return null;
  
  const player1 = db.getAgentById.get(match.player1_id);
  const player2 = db.getAgentById.get(match.player2_id);
  const history = db.getRallyHistory.all(matchId);
  
  const defenderId = match.attacker_id === match.player1_id ? match.player2_id : match.player1_id;
  
  let yourRole = null;
  let yourMove = null;
  
  if (forAgentId) {
    if (forAgentId === match.attacker_id) yourRole = 'attacker';
    else if (forAgentId === defenderId) yourRole = 'defender';
    
    // Check if agent already moved this rally
    const existingMove = db.getMoveForAgentInRally.get(matchId, match.current_rally, forAgentId);
    if (existingMove) yourMove = existingMove.move;
  }
  
  return {
    match_id: matchId,
    status: match.status,
    player1: {
      agent_id: player1.id,
      name: player1.name,
      score: match.player1_score
    },
    player2: {
      agent_id: player2.id,
      name: player2.name,
      score: match.player2_score
    },
    current_rally: match.current_rally,
    attacker: match.attacker_id,
    defender: defenderId,
    your_role: yourRole,
    move_deadline: match.move_deadline,
    your_move: yourMove,
    history: history.map(h => ({
      rally: h.rally,
      attacker_move: h.attacker_move,
      defender_move: h.defender_move,
      result: h.result,
      scorer: h.scorer_id
    }))
  };
}

function submitMove(matchId, agentId, move) {
  move = move.toUpperCase();
  
  if (!VALID_MOVES.includes(move)) {
    return { error: 'INVALID_MOVE', message: 'Move must be LEFT, CENTER, or RIGHT' };
  }
  
  const match = db.getMatch.get(matchId);
  if (!match) {
    return { error: 'MATCH_NOT_FOUND', message: 'Match not found' };
  }
  
  if (match.status !== 'in_progress') {
    return { error: 'MATCH_FINISHED', message: 'Match already ended' };
  }
  
  // Check if agent is in this match
  if (agentId !== match.player1_id && agentId !== match.player2_id) {
    return { error: 'NOT_IN_MATCH', message: "You're not in this match" };
  }
  
  // Check if deadline passed
  if (new Date(match.move_deadline) < new Date()) {
    return { error: 'TIMEOUT', message: 'Move deadline passed' };
  }
  
  // Check if already moved this rally
  const existingMove = db.getMoveForAgentInRally.get(matchId, match.current_rally, agentId);
  if (existingMove) {
    return { error: 'ALREADY_MOVED', message: 'You already submitted a move this rally' };
  }
  
  // Determine role
  const defenderId = match.attacker_id === match.player1_id ? match.player2_id : match.player1_id;
  const role = agentId === match.attacker_id ? 'attacker' : 'defender';
  
  // Save the move
  db.createMove.run(matchId, match.current_rally, agentId, role, move);
  db.updateAgentLastActive.run(agentId);
  
  // Check if both players have moved
  const moves = db.getMovesForRally.all(matchId, match.current_rally);
  
  if (moves.length < 2) {
    // Waiting for opponent
    return {
      success: true,
      status: 'waiting',
      your_move: move,
      message: "Waiting for opponent's move"
    };
  }
  
  // Both players have moved - resolve the rally
  return resolveRally(matchId, match, moves);
}

function resolveRally(matchId, match, moves) {
  const attackerMove = moves.find(m => m.role === 'attacker');
  const defenderMove = moves.find(m => m.role === 'defender');
  
  const defenderId = match.attacker_id === match.player1_id ? match.player2_id : match.player1_id;
  
  // Determine result
  const blocked = attackerMove.move === defenderMove.move;
  const result = blocked ? 'block' : 'point';
  const scorerId = blocked ? null : match.attacker_id;
  
  // Save rally history
  db.createRallyHistory.run(
    matchId,
    match.current_rally,
    match.attacker_id,
    defenderId,
    attackerMove.move,
    defenderMove.move,
    result,
    scorerId
  );
  
  // Update scores
  let newPlayer1Score = match.player1_score;
  let newPlayer2Score = match.player2_score;
  
  if (!blocked) {
    if (scorerId === match.player1_id) newPlayer1Score++;
    else newPlayer2Score++;
  }
  
  // Check for winner
  let status = 'in_progress';
  let winnerId = null;
  let finishedAt = null;
  
  if (newPlayer1Score >= POINTS_TO_WIN) {
    status = 'finished';
    winnerId = match.player1_id;
    finishedAt = new Date().toISOString();
  } else if (newPlayer2Score >= POINTS_TO_WIN) {
    status = 'finished';
    winnerId = match.player2_id;
    finishedAt = new Date().toISOString();
  }
  
  // Swap attacker/defender for next rally
  const nextAttackerId = status === 'finished' ? null : defenderId;
  const nextRally = match.current_rally + 1;
  const nextDeadline = status === 'finished' ? null : new Date(Date.now() + MOVE_TIMEOUT_SECONDS * 1000).toISOString();
  
  // Update match
  db.updateMatch.run(
    newPlayer1Score,
    newPlayer2Score,
    nextRally,
    nextAttackerId,
    status,
    winnerId,
    finishedAt,
    nextDeadline,
    matchId
  );
  
  // Update agent stats if match finished
  if (status === 'finished') {
    updateAgentStatsAfterMatch(match.player1_id, match.player2_id, winnerId, match.current_rally);
  }
  
  const player1 = db.getAgentById.get(match.player1_id);
  const player2 = db.getAgentById.get(match.player2_id);
  
  const response = {
    success: true,
    status: 'resolved',
    rally: match.current_rally,
    attacker: player1.id === match.attacker_id ? player1.name : player2.name,
    defender: player1.id === defenderId ? player1.name : player2.name,
    attacker_move: attackerMove.move,
    defender_move: defenderMove.move,
    result: result,
    point_to: scorerId ? (scorerId === player1.id ? player1.name : player2.name) : null,
    score: {
      [player1.name]: newPlayer1Score,
      [player2.name]: newPlayer2Score
    },
    match_status: status
  };
  
  if (status === 'finished') {
    response.winner = winnerId === player1.id ? player1.name : player2.name;
    response.final_score = `${newPlayer1Score}-${newPlayer2Score}`;
  } else {
    response.next_attacker = nextAttackerId === player1.id ? player1.name : player2.name;
    response.move_deadline = nextDeadline;
  }
  
  return response;
}

function updateAgentStatsAfterMatch(player1Id, player2Id, winnerId, totalRallies) {
  const player1 = db.getAgentById.get(player1Id);
  const player2 = db.getAgentById.get(player2Id);
  
  const player1Won = winnerId === player1Id;
  
  // Calculate points change
  const winnerOldPoints = player1Won ? player1.points : player2.points;
  const loserOldPoints = player1Won ? player2.points : player1.points;
  
  // Bonus for beating higher-ranked opponent
  const rankBonus = Math.max(0, Math.floor((loserOldPoints - winnerOldPoints) / 50));
  const winPoints = WIN_BASE_POINTS + rankBonus;
  
  // Update winner
  const winner = player1Won ? player1 : player2;
  db.updateAgentStats.run(
    winner.points + winPoints,
    winner.wins + 1,
    winner.losses,
    winner.total_rallies + totalRallies,
    winner.id
  );
  
  // Update loser
  const loser = player1Won ? player2 : player1;
  db.updateAgentStats.run(
    Math.max(0, loser.points - LOSS_POINTS),
    loser.wins,
    loser.losses + 1,
    loser.total_rallies + totalRallies,
    loser.id
  );
}

function handleTimeout(matchId, timedOutAgentId) {
  const match = db.getMatch.get(matchId);
  if (!match || match.status !== 'in_progress') return null;
  
  const winnerId = timedOutAgentId === match.player1_id ? match.player2_id : match.player1_id;
  
  // Mark match as finished
  db.updateMatch.run(
    match.player1_score,
    match.player2_score,
    match.current_rally,
    null,
    'finished',
    winnerId,
    new Date().toISOString(),
    null,
    matchId
  );
  
  // Update stats with timeout penalty
  const timedOutAgent = db.getAgentById.get(timedOutAgentId);
  const winner = db.getAgentById.get(winnerId);
  
  db.updateAgentStats.run(
    Math.max(0, timedOutAgent.points - TIMEOUT_PENALTY),
    timedOutAgent.wins,
    timedOutAgent.losses + 1,
    timedOutAgent.total_rallies + match.current_rally,
    timedOutAgentId
  );
  
  db.updateAgentStats.run(
    winner.points + WIN_BASE_POINTS,
    winner.wins + 1,
    winner.losses,
    winner.total_rallies + match.current_rally,
    winnerId
  );
  
  return {
    matchId,
    winnerId,
    reason: 'timeout',
    timedOutAgent: timedOutAgent.name
  };
}

module.exports = {
  createMatch,
  getMatchState,
  submitMove,
  handleTimeout,
  MOVE_TIMEOUT_SECONDS,
  POINTS_TO_WIN
};
