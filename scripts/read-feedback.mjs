// Print the feedback friends sent from the last Liner Notes slide, newest first.
// Usage: node scripts/read-feedback.mjs [group-id]
import { d1Query } from "./lib/remote-d1.mjs";

const group = process.argv[2];
if (group && !/^[a-z0-9-]+$/.test(group)) throw new Error("Group IDs are lowercase letters, numbers and hyphens.");
const rows = d1Query(`SELECT f.created_at AS createdAt, f.group_id AS groupId, u.username, f.body
  FROM record_feedback f JOIN record_users u ON u.id = f.user_id
  ${group ? `WHERE f.group_id = '${group}'` : ""}
  ORDER BY f.created_at DESC`);
if (!rows.length) console.log("No feedback yet.");
for (const row of rows) {
  console.log(`\n${row.createdAt.slice(0, 16).replace("T", " ")} UTC · ${row.username} (${row.groupId || "no group"})\n${row.body}`);
}
