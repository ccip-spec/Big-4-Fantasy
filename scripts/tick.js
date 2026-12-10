/* Runs every 10 minutes: the draft clock, then waivers and trades. */
const { rpc, ready } = require("./lib.js");
if (!ready()){ console.log("SUPABASE_URL / SUPABASE_SERVICE_KEY not set; nothing to do."); process.exit(0); }
(async () => {
  const picks = await require("./autopick.js").run(await rpc("job_leagues"));
  const moves = await require("./transactions.js").run(await rpc("job_leagues"));
  console.log(`draft clock: ${picks} pick(s) · transactions: ${moves} move(s)`);
})().catch(e => { console.error(e); process.exit(1); });
