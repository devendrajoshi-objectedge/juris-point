// Manage Juris Point users from the command line.
//   npm run user -- add <username> [--role admin|advocate|member|viewer] [--name "Full Name"]
//   npm run user -- passwd <username>
//   npm run user -- remove <username>
//   npm run user -- list
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { createAuth, ROLES } from "../auth.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const auth = createAuth(path.join(ROOT, "data"));
const [cmd, username, ...rest] = process.argv.slice(2);
const opt = k => { const i = rest.indexOf("--" + k); return i >= 0 ? rest[i + 1] : undefined; };

function askHidden(q) {
  return new Promise(ok => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, a => { rl.close(); process.stdout.write("\n"); ok(a); });
  });
}
async function newPassword() {
  const a = await askHidden("Password (8+ characters): ");
  const b = await askHidden("Repeat password: ");
  if (a !== b) throw new Error("Passwords don't match.");
  return a;
}

try {
  if (cmd === "add" && username) {
    const role = opt("role") || "member";
    auth.addUser({ username, password: await newPassword(), name: opt("name") || username, role });
    console.log(`Added ${username} (${role}).`);
  } else if (cmd === "passwd" && username) {
    auth.setPassword(username, await newPassword());
    console.log(`Password changed for ${username}. Their open sessions were signed out.`);
  } else if (cmd === "remove" && username) {
    auth.removeUser(username);
    console.log(`Removed ${username}.`);
  } else if (cmd === "list") {
    for (const u of auth.listUsers()) console.log(`${u.username.padEnd(20)} ${u.role.padEnd(9)} ${u.name}`);
  } else {
    console.log(`Usage:
  npm run user -- add <username> [--role ${ROLES.join("|")}] [--name "Full Name"]
  npm run user -- passwd <username>
  npm run user -- remove <username>
  npm run user -- list`);
  }
} catch (e) {
  console.error("Error: " + e.message);
  process.exit(1);
}
