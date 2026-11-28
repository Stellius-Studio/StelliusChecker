#!/usr/bin/env node
// GitHub credentials use the mounted store. GitLab credentials are supplied only for this host.
const prompt = process.argv[2] ?? '';
let origin;
try { origin = new URL(/'(https:\/\/[^']+)'/.exec(prompt)?.[1] ?? '').origin; }
catch { process.exit(1); }
if (origin !== 'https://git.lumine.io' || !process.env.CHECKER_GITLAB_TOKEN) process.exit(1);
if (/username/i.test(prompt)) process.stdout.write('oauth2\n');
else if (/password/i.test(prompt)) process.stdout.write(`${process.env.CHECKER_GITLAB_TOKEN}\n`);
else process.exit(1);
