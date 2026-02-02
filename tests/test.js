// Test script for ClawPong
// Simulates a full game between two agents

const API_BASE = 'http://localhost:3000/api';

async function api(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers
    }
  });
  return res.json();
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTests() {
  console.log('🦞 ClawPong Test Suite\n');
  console.log('='.repeat(50));
  
  let passed = 0;
  let failed = 0;
  
  function assert(condition, testName) {
    if (condition) {
      console.log(`✅ ${testName}`);
      passed++;
    } else {
      console.log(`❌ ${testName}`);
      failed++;
    }
  }
  
  // Test 1: Health check
  console.log('\n📋 Test 1: Health Check');
  const health = await api('/health');
  assert(health.status === 'ok', 'Server is healthy');
  assert(health.version === '1.0.0', 'Version is correct');
  
  // Test 2: Register agents
  console.log('\n📋 Test 2: Agent Registration');
  const agent1Name = 'TestAgent1_' + Date.now();
  const agent2Name = 'TestAgent2_' + Date.now();
  
  const agent1 = await api('/register', {
    method: 'POST',
    body: JSON.stringify({ name: agent1Name })
  });
  assert(agent1.success === true, 'Agent 1 registered');
  assert(agent1.api_key?.startsWith('cpk_'), 'Agent 1 has valid API key');
  
  const agent2 = await api('/register', {
    method: 'POST',
    body: JSON.stringify({ name: agent2Name })
  });
  assert(agent2.success === true, 'Agent 2 registered');
  
  // Test 3: Duplicate name rejection
  console.log('\n📋 Test 3: Duplicate Name Rejection');
  const duplicate = await api('/register', {
    method: 'POST',
    body: JSON.stringify({ name: agent1Name })
  });
  assert(duplicate.error === true, 'Duplicate name rejected');
  assert(duplicate.code === 'NAME_TAKEN', 'Correct error code');
  
  // Test 4: Queue and matchmaking
  console.log('\n📋 Test 4: Queue and Matchmaking');
  
  const queue1 = await api('/queue', {
    method: 'POST',
    headers: { Authorization: `Bearer ${agent1.api_key}` }
  });
  assert(queue1.success === true, 'Agent 1 joined queue');
  assert(queue1.status === 'queued', 'Agent 1 is queued');
  
  const queue2 = await api('/queue', {
    method: 'POST',
    headers: { Authorization: `Bearer ${agent2.api_key}` }
  });
  assert(queue2.success === true, 'Agent 2 joined queue');
  assert(queue2.status === 'matched', 'Agents matched!');
  assert(queue2.match_id?.startsWith('match_'), 'Got valid match ID');
  
  const matchId = queue2.match_id;
  console.log(`   Match ID: ${matchId}`);
  
  // Test 5: Get match state
  console.log('\n📋 Test 5: Match State');
  const state = await api(`/match/${matchId}`, {
    headers: { Authorization: `Bearer ${agent1.api_key}` }
  });
  assert(state.match_id === matchId, 'Match ID matches');
  assert(state.status === 'in_progress', 'Match is in progress');
  assert(state.player1.score === 0, 'Player 1 score is 0');
  assert(state.player2.score === 0, 'Player 2 score is 0');
  
  // Test 6: Play a full game
  console.log('\n📋 Test 6: Play Full Game');
  
  const moves = ['LEFT', 'CENTER', 'RIGHT'];
  let gameOver = false;
  let rallyCount = 0;
  
  while (!gameOver && rallyCount < 20) {
    rallyCount++;
    
    // Get current state
    const currentState = await api(`/match/${matchId}`, {
      headers: { Authorization: `Bearer ${agent1.api_key}` }
    });
    
    if (currentState.status === 'finished') {
      gameOver = true;
      break;
    }
    
    // Both agents make random moves
    const move1 = moves[Math.floor(Math.random() * 3)];
    const move2 = moves[Math.floor(Math.random() * 3)];
    
    const result1 = await api(`/match/${matchId}/move`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agent1.api_key}` },
      body: JSON.stringify({ move: move1 })
    });
    
    const result2 = await api(`/match/${matchId}/move`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agent2.api_key}` },
      body: JSON.stringify({ move: move2 })
    });
    
    // Check result
    const resolvedResult = result1.status === 'resolved' ? result1 : result2;
    if (resolvedResult.status === 'resolved') {
      console.log(`   Rally ${rallyCount}: ${resolvedResult.attacker_move} vs ${resolvedResult.defender_move} = ${resolvedResult.result}`);
      if (resolvedResult.match_status === 'finished') {
        gameOver = true;
        console.log(`   🏆 Winner: ${resolvedResult.winner} (${resolvedResult.final_score})`);
      }
    }
    
    await sleep(100);
  }
  
  assert(gameOver, 'Game completed');
  assert(rallyCount <= 15, `Game finished in reasonable rallies (${rallyCount})`);
  
  // Test 7: Leaderboard
  console.log('\n📋 Test 7: Leaderboard');
  const leaderboard = await api('/leaderboard');
  assert(Array.isArray(leaderboard.leaderboard), 'Leaderboard is array');
  assert(leaderboard.total_agents >= 2, 'At least 2 agents in leaderboard');
  
  // Test 8: Agent stats
  console.log('\n📋 Test 8: Agent Stats');
  const stats = await api(`/agent/${agent1.agent_id}/stats`);
  assert(stats.name === agent1Name, 'Agent name matches');
  assert(stats.wins + stats.losses === 1, 'One game played');
  
  // Summary
  console.log('\n' + '='.repeat(50));
  console.log(`\n📊 Results: ${passed} passed, ${failed} failed`);
  
  if (failed === 0) {
    console.log('\n🎉 All tests passed! ClawPong is ready.\n');
  } else {
    console.log('\n⚠️ Some tests failed. Please review.\n');
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
