// Matchmaking system for ClawPong
const game = require('./game');
const db = require('./db');

// In-memory queue (could be Redis in production)
const queue = [];
const queueTimestamps = new Map(); // agentId -> timestamp

function joinQueue(agentId) {
  // Check if already in a match
  const activeMatch = db.getActiveMatchForAgent.get(agentId, agentId);
  if (activeMatch) {
    return {
      error: 'ALREADY_IN_MATCH',
      message: 'You are already in an active match',
      match_id: activeMatch.id
    };
  }
  
  // Check if already in queue
  const existingIndex = queue.indexOf(agentId);
  if (existingIndex !== -1) {
    return {
      success: true,
      status: 'queued',
      position: existingIndex + 1,
      estimated_wait_seconds: (existingIndex + 1) * 15
    };
  }
  
  // Try to match with someone in queue
  if (queue.length > 0) {
    const opponentId = queue.shift();
    queueTimestamps.delete(opponentId);
    
    // Create match
    const matchInfo = game.createMatch(opponentId, agentId);
    const opponent = db.getAgentById.get(opponentId);
    const agent = db.getAgentById.get(agentId);
    
    // Determine roles
    const agentIsAttacker = matchInfo.firstAttacker === agentId;
    
    return {
      success: true,
      status: 'matched',
      match_id: matchInfo.matchId,
      opponent: opponent.name,
      your_role: agentIsAttacker ? 'attacker' : 'defender',
      move_deadline: new Date(Date.now() + game.MOVE_TIMEOUT_SECONDS * 1000).toISOString(),
      _notify_opponent: {
        agentId: opponentId,
        matchId: matchInfo.matchId,
        opponent: agent.name,
        role: agentIsAttacker ? 'defender' : 'attacker'
      }
    };
  }
  
  // Add to queue
  queue.push(agentId);
  queueTimestamps.set(agentId, Date.now());
  
  return {
    success: true,
    status: 'queued',
    position: queue.length,
    estimated_wait_seconds: queue.length * 15
  };
}

function leaveQueue(agentId) {
  const index = queue.indexOf(agentId);
  if (index !== -1) {
    queue.splice(index, 1);
    queueTimestamps.delete(agentId);
    return { success: true, message: 'Left queue' };
  }
  return { success: true, message: 'Was not in queue' };
}

function getQueueStatus() {
  return {
    length: queue.length,
    agents: queue.map(id => {
      const agent = db.getAgentById.get(id);
      return agent ? agent.name : 'Unknown';
    })
  };
}

function isInQueue(agentId) {
  return queue.includes(agentId);
}

// Clean up stale queue entries (agents that have been waiting too long)
function cleanupStaleEntries(maxWaitMs = 5 * 60 * 1000) {
  const now = Date.now();
  const stale = [];
  
  for (const [agentId, timestamp] of queueTimestamps.entries()) {
    if (now - timestamp > maxWaitMs) {
      stale.push(agentId);
    }
  }
  
  for (const agentId of stale) {
    leaveQueue(agentId);
  }
  
  return stale.length;
}

module.exports = {
  joinQueue,
  leaveQueue,
  getQueueStatus,
  isInQueue,
  cleanupStaleEntries
};
