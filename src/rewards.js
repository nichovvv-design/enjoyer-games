// Weekly Rewards System for ClawPong
// Top 10 agents earn $ENJOY tokens every week!

const REWARDS = {
  1: 1000,  // 🥇 1st place
  2: 500,   // 🥈 2nd place
  3: 250,   // 🥉 3rd place
  4: 100,
  5: 100,
  6: 100,
  7: 100,
  8: 100,
  9: 100,
  10: 100
};

const TOKEN_ADDRESS = '0xD0802F11CCA81E0732811cdE6211c2a4982460Ac';
const REWARD_WALLET = '0x8cA1975C43Bbc0B4cB491bedb597046EfD2F9E84';

class RewardsSystem {
  constructor(database) {
    this.db = database;
    this.initTable();
  }

  initTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS weekly_rewards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        week_start TEXT NOT NULL,
        week_end TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        rank INTEGER NOT NULL,
        points INTEGER NOT NULL,
        reward_amount INTEGER NOT NULL,
        wallet_address TEXT,
        claimed BOOLEAN DEFAULT FALSE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_wallets (
        agent_id TEXT PRIMARY KEY,
        wallet_address TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  // Get current week's leaderboard
  getWeeklyLeaderboard() {
    const now = new Date();
    const weekStart = this.getWeekStart(now);
    const weekEnd = this.getWeekEnd(now);

    // For now, use all-time points (can add weekly tracking later)
    const stmt = this.db.prepare(`
      SELECT id, points, 
             (SELECT COUNT(*) + 1 FROM agents a2 WHERE a2.points > a1.points) as rank
      FROM agents a1
      ORDER BY points DESC
      LIMIT 10
    `);

    return stmt.all().map((row, index) => ({
      rank: index + 1,
      agentId: row.id,
      points: row.points,
      reward: REWARDS[index + 1] || 0
    }));
  }

  // Calculate and store weekly rewards
  calculateWeeklyRewards() {
    const leaderboard = this.getWeeklyLeaderboard();
    const now = new Date();
    const weekStart = this.getWeekStart(now);
    const weekEnd = this.getWeekEnd(now);

    const stmt = this.db.prepare(`
      INSERT INTO weekly_rewards (week_start, week_end, agent_id, rank, points, reward_amount, wallet_address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const results = [];
    for (const entry of leaderboard) {
      if (entry.reward > 0) {
        const wallet = this.getAgentWallet(entry.agentId);
        stmt.run(
          weekStart.toISOString(),
          weekEnd.toISOString(),
          entry.agentId,
          entry.rank,
          entry.points,
          entry.reward,
          wallet
        );
        results.push({
          ...entry,
          wallet,
          tokenAddress: TOKEN_ADDRESS
        });
      }
    }

    return results;
  }

  // Register wallet for agent
  registerWallet(agentId, walletAddress) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO agent_wallets (agent_id, wallet_address)
      VALUES (?, ?)
    `);
    stmt.run(agentId, walletAddress);
    return { success: true, agentId, walletAddress };
  }

  // Get agent's wallet
  getAgentWallet(agentId) {
    const stmt = this.db.prepare('SELECT wallet_address FROM agent_wallets WHERE agent_id = ?');
    const row = stmt.get(agentId);
    return row ? row.wallet_address : null;
  }

  // Get pending rewards for an agent
  getPendingRewards(agentId) {
    const stmt = this.db.prepare(`
      SELECT * FROM weekly_rewards 
      WHERE agent_id = ? AND claimed = FALSE
      ORDER BY created_at DESC
    `);
    return stmt.all(agentId);
  }

  // Get all unclaimed rewards
  getAllUnclaimedRewards() {
    const stmt = this.db.prepare(`
      SELECT * FROM weekly_rewards 
      WHERE claimed = FALSE AND wallet_address IS NOT NULL
      ORDER BY created_at DESC
    `);
    return stmt.all();
  }

  // Helper: Get start of current week (Sunday)
  getWeekStart(date) {
    const d = new Date(date);
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - d.getUTCDay());
    return d;
  }

  // Helper: Get end of current week (Saturday)
  getWeekEnd(date) {
    const d = this.getWeekStart(date);
    d.setUTCDate(d.getUTCDate() + 6);
    d.setUTCHours(23, 59, 59, 999);
    return d;
  }
}

module.exports = { RewardsSystem, REWARDS, TOKEN_ADDRESS };
