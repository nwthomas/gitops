// Seals the settings each Folklore app needs, and only those, from Folklore's .env file.
//
//   node scripts/seal-folklore-secrets.mjs ../folklore/.env              every app
//   node scripts/seal-folklore-secrets.mjs ../folklore/.env folklore     one app
//
// Values go straight from .env to kubeseal over SSH. They are never printed or written to disk unsealed.
// Sealing gives new output every time, so sealing an app again restarts its pods on the next sync.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";

const NAMESPACE = "applications";
const KUBESEAL_HOST = "red1";
const KUBESEAL = "kubeseal --controller-name sealed-secrets --controller-namespace kube-system -o json";
const OUTPUT_DIRECTORY = join(import.meta.dirname, "../helm/folklore");

const shared = [
  "DATABASE_URL",
  "DATABASE_CA_CERT",
  "FOLKLORE_S3_ENDPOINT",
  "FOLKLORE_S3_BUCKET",
  "FOLKLORE_S3_REGION",
  "FOLKLORE_S3_ACCESS_KEY_ID",
  "FOLKLORE_S3_SECRET_ACCESS_KEY",
  "FOLKLORE_SECRETS_KEY",
];
const github = [
  "FOLKLORE_SESSION_KEY",
  "GITHUB_APP_ID",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
];

// For each app: where its chart expects a secret's sealed values, the secret's name, and what goes in it.
// Settings are listed by their name in .env; `files` and `renamed` map a key in the secret to one.
const apps = {
  folklore: {
    web: {
      secret: "folklore-web",
      required: [...shared, ...github, "GITHUB_APP_SLUG", "GITHUB_WEBHOOK_SECRET", "RESEND_API_KEY", "EMAIL_FROM"],
      optional: ["FOLKLORE_SECRETS_PREVIOUS_KEYS"],
    },
    worker: {
      secret: "folklore-worker",
      required: [...shared, ...github],
      optional: [
        "FOLKLORE_SECRETS_PREVIOUS_KEYS",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "XAI_API_KEY",
        "EXA_API_KEY",
        "LOCAL_MODEL_API_KEY",
      ],
    },
    githubApp: {
      secret: "folklore-github-app",
      files: { "private-key.pem": "GITHUB_APP_PRIVATE_KEY_PATH" },
    },
  },
  "sandbox-host": {
    host: {
      secret: "folklore-sandbox-host",
      required: shared,
      optional: ["FOLKLORE_SECRETS_PREVIOUS_KEYS"],
    },
  },
  temporal: {
    database: {
      secret: "folklore-temporal",
      renamed: {
        host: "TEMPORAL_DB_HOST",
        user: "TEMPORAL_DB_USER",
        password: "TEMPORAL_DB_PASSWORD",
        "ca.crt": "DATABASE_CA_CERT",
      },
    },
  },
};

const [envFile, onlyApp] = process.argv.slice(2);

if (envFile === undefined || (onlyApp !== undefined && !(onlyApp in apps))) {
  console.error(`Usage: node scripts/seal-folklore-secrets.mjs <path to .env> [${Object.keys(apps).join(" | ")}]`);
  process.exit(1);
}

const envDirectory = dirname(resolve(envFile));
const env = parseEnv(readFileSync(envFile, "utf8"));

env.DATABASE_CA_CERT ||= readDatabaseCertificate();
mkdirSync(OUTPUT_DIRECTORY, { recursive: true });

for (const app of onlyApp === undefined ? Object.keys(apps) : [onlyApp]) {
  sealApp(app);
}

// The certificate file that DATABASE_URL names, as base64. The apps accept it in that form.
function readDatabaseCertificate() {
  const path = URL.parse(env.DATABASE_URL ?? "")?.searchParams.get("sslrootcert");

  return path ? readFile(path)?.toString("base64") : undefined;
}

function readFile(path) {
  try {
    return readFileSync(resolve(envDirectory, path));
  } catch {
    return undefined;
  }
}

function sealApp(app) {
  const problems = new Set();
  const secrets = Object.entries(apps[app]).map(([chartKey, definition]) => {
    return { chartKey, name: definition.secret, data: collectData(definition, problems) };
  });

  if (problems.size > 0) {
    console.error(`${app}: not sealed\n  ${[...problems].join("\n  ")}`);
    process.exitCode = 1;

    return;
  }

  const values = {};

  for (const { chartKey, name, data } of secrets) {
    values[chartKey] = { sealedSecret: { encryptedData: seal(name, data) } };
    console.log(`${name}: ${Object.keys(data).join(", ")}`);
  }

  const file = join(OUTPUT_DIRECTORY, `${app}-sealed-values.yaml`);

  // JSON is valid YAML, and this avoids a YAML dependency.
  writeFileSync(file, `# Made by scripts/seal-folklore-secrets.mjs\n${JSON.stringify(values, null, 2)}\n`);
  console.log(`Wrote ${file}\n`);
}

function collectData({ required = [], optional = [], files = {}, renamed = {} }, problems) {
  const data = {};
  const settings = [...required, ...optional].map((name) => [name, name]);

  for (const [key, name] of [...settings, ...Object.entries(renamed)]) {
    const value = env[name];

    if (value) {
      if (/\b(localhost|127\.0\.0\.1)\b/.test(value)) {
        problems.add(`${name} points to this computer, which the cluster can't reach`);
      }

      // Temporal reads its certificate as a PEM file, which .env may hold as base64 or with escaped newlines.
      const isBase64Certificate = key === "ca.crt" && !value.includes("BEGIN");

      data[key] = isBase64Certificate ? value : encode(key === "ca.crt" ? value.replaceAll("\\n", "\n") : value);
    } else if (!optional.includes(name)) {
      problems.add(`${name} is missing or empty`);
    }
  }

  for (const [key, name] of Object.entries(files)) {
    const contents = env[name] ? readFile(env[name]) : undefined;

    if (contents === undefined) {
      problems.add(`${name} doesn't name a readable file`);
    } else {
      data[key] = contents.toString("base64");
    }
  }

  return data;
}

function encode(value) {
  return Buffer.from(value).toString("base64");
}

function seal(name, data) {
  const secret = { apiVersion: "v1", kind: "Secret", metadata: { name, namespace: NAMESPACE }, data };
  const result = spawnSync("ssh", [KUBESEAL_HOST, KUBESEAL], {
    input: JSON.stringify(secret),
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  });

  if (result.status !== 0) {
    console.error(`kubeseal failed for ${name} on ${KUBESEAL_HOST}`);
    process.exit(1);
  }

  return JSON.parse(result.stdout).spec.encryptedData;
}
