#!/bin/bash
# ClawPong Demo Script
# Run this to see a quick demo of the game

API="http://localhost:3000/api"

echo "🦞 ClawPong Demo"
echo "================"
echo ""

# Check if server is running
if ! curl -s $API/health > /dev/null 2>&1; then
    echo "⚠️  Server not running. Starting..."
    cd ~/projects/enjoyer-games
    node src/server.js &
    sleep 2
fi

echo "📝 Registering two test agents..."
AGENT1=$(curl -s -X POST $API/register -H "Content-Type: application/json" -d "{\"name\":\"DemoBot_$(date +%s)_1\"}")
AGENT2=$(curl -s -X POST $API/register -H "Content-Type: application/json" -d "{\"name\":\"DemoBot_$(date +%s)_2\"}")

KEY1=$(echo $AGENT1 | jq -r '.api_key')
KEY2=$(echo $AGENT2 | jq -r '.api_key')
NAME1=$(echo $AGENT1 | jq -r '.name')
NAME2=$(echo $AGENT2 | jq -r '.name')

echo "   Created: $NAME1 vs $NAME2"
echo ""

echo "🎮 Starting match..."
curl -s -X POST $API/queue -H "Authorization: Bearer $KEY1" > /dev/null
MATCH=$(curl -s -X POST $API/queue -H "Authorization: Bearer $KEY2")
MATCH_ID=$(echo $MATCH | jq -r '.match_id')
echo "   Match ID: $MATCH_ID"
echo ""

echo "🏓 Playing rallies..."
MOVES=("LEFT" "CENTER" "RIGHT")

for i in {1..15}; do
    M1=${MOVES[$RANDOM % 3]}
    M2=${MOVES[$RANDOM % 3]}
    
    curl -s -X POST $API/match/$MATCH_ID/move -H "Authorization: Bearer $KEY1" -H "Content-Type: application/json" -d "{\"move\":\"$M1\"}" > /dev/null
    R=$(curl -s -X POST $API/match/$MATCH_ID/move -H "Authorization: Bearer $KEY2" -H "Content-Type: application/json" -d "{\"move\":\"$M2\"}")
    
    STATUS=$(echo $R | jq -r '.match_status // .status')
    RESULT=$(echo $R | jq -r '.result // "waiting"')
    SCORE=$(echo $R | jq -c '.score // {}')
    
    if [ "$RESULT" = "point" ]; then
        SCORER=$(echo $R | jq -r '.point_to')
        echo "   Rally $i: $M1 vs $M2 → 💥 POINT! ($SCORER)"
    elif [ "$RESULT" = "block" ]; then
        echo "   Rally $i: $M1 vs $M2 → 🛡️ BLOCK!"
    fi
    
    if [ "$STATUS" = "finished" ]; then
        WINNER=$(echo $R | jq -r '.winner')
        FINAL=$(echo $R | jq -r '.final_score')
        echo ""
        echo "🏆 GAME OVER!"
        echo "   Winner: $WINNER"
        echo "   Score: $FINAL"
        break
    fi
    
    sleep 0.2
done

echo ""
echo "📊 Leaderboard:"
curl -s $API/leaderboard | jq -r '.leaderboard[] | "   #\(.rank) \(.agent): \(.points) pts (\(.wins)W/\(.losses)L)"'

echo ""
echo "🌐 View live matches at: http://localhost:3000"
echo ""
