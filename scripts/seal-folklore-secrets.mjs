// Seals the settings that each Folklore app, Temporal, and the Cloudflare tunnel need, and only those, from one
// or more env files. Later files win.
//
//   node scripts/seal-folklore-secrets.mjs all ../folklore/.env ~/.config/folklore/cluster.env
//
// docs/SETUP.md lists what goes in cluster.env. Values go straight from the files to kubeseal over SSH.
// They are never printed or written to disk unsealed.
// Sealing gives new output every time, so sealing an app again restarts its pods on the next sync.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";

const NAMESPACE = "applications";
const KUBESEAL =
  "kubeseal --controller-name sealed-secrets --controller-namespace kube-system -o json";
const HELM_DIRECTORY = join(import.meta.dirname, "../helm");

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
// Settings are listed by their name in the env files; `files` and `renamed` map a key in the secret to one.
// `fixed` holds values that are the same everywhere.
const apps = {
  postgres: {
    folkloreRole: {
      secret: "folklore-postgres-folklore-role",
      fixed: { username: "folklore" },
      renamed: { password: "FOLKLORE_DB_PASSWORD" },
    },
    temporalRole: {
      secret: "folklore-postgres-temporal-role",
      fixed: { username: "temporal" },
      renamed: { password: "TEMPORAL_DB_PASSWORD" },
    },
    // The same storage as Folklore's files, in a bucket of its own that the chart names
    backups: {
      secret: "folklore-postgres-backups",
      renamed: {
        endpoint: "FOLKLORE_S3_ENDPOINT",
        region: "FOLKLORE_S3_REGION",
        "access-key-id": "FOLKLORE_S3_ACCESS_KEY_ID",
        "secret-access-key": "FOLKLORE_S3_SECRET_ACCESS_KEY",
      },
    },
  },
  folklore: {
    web: {
      secret: "folklore-web",
      required: [
        ...shared,
        ...github,
        "GITHUB_APP_SLUG",
        "GITHUB_WEBHOOK_SECRET",
        "RESEND_API_KEY",
        "EMAIL_FROM",
        "FOLKLORE_SANDBOX_HOSTS",
      ],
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
      required: [
        ...shared,
        "FOLKLORE_HOST_ID",
        "FOLKLORE_HOST_ADDRESS",
        "FOLKLORE_HOST_INTERFACE",
        "FOLKLORE_HOST_PORTS",
        "FOLKLORE_HOST_DESKTOP_PORT",
      ],
      optional: ["FOLKLORE_SECRETS_PREVIOUS_KEYS"],
    },
  },
  temporal: {
    database: {
      secret: "temporal",
      renamed: {
        host: "TEMPORAL_DB_HOST",
        user: "TEMPORAL_DB_USER",
        password: "TEMPORAL_DB_PASSWORD",
        "ca.crt": "DATABASE_CA_CERT",
      },
    },
  },
  "cloudflare-tunnel": {
    tunnel: {
      secret: "cloudflare-tunnel",
      renamed: { token: "CLOUDFLARE_TUNNEL_TOKEN" },
    },
  },
};

// These aren't only for Folklore, so their sealed values are with their own charts.
const appsWithOwnChart = ["temporal", "cloudflare-tunnel"];

const [chosenApp, ...envFiles] = process.argv.slice(2);

if (envFiles.length === 0 || (chosenApp !== "all" && !(chosenApp in apps))) {
  console.error(
    `Usage: node scripts/seal-folklore-secrets.mjs <${Object.keys(apps).join(" | ")} | all> <env file>...`,
  );
  process.exit(1);
}

// Paths in the env files are relative to the first one.
const envDirectory = dirname(resolve(envFiles[0]));
const env = Object.assign(
  {},
  ...envFiles.map((file) => parseEnv(readFileSync(file, "utf8"))),
);

if (!env.KUBESEAL_SSH_HOST) {
  console.error(
    "Set KUBESEAL_SSH_HOST in one of the env files, as docs/SETUP.md describes",
  );
  process.exit(1);
}

env.DATABASE_CA_CERT ||= readDatabaseCertificate();

for (const app of chosenApp === "all" ? Object.keys(apps) : [chosenApp]) {
  sealApp(app);
}

// The certificate file that DATABASE_URL names, as base64. The apps accept it in that form.
function readDatabaseCertificate() {
  const path = URL.parse(env.DATABASE_URL ?? "")?.searchParams.get(
    "sslrootcert",
  );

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
    return {
      chartKey,
      name: definition.secret,
      data: collectData(definition, problems),
    };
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

  const file = appsWithOwnChart.includes(app)
    ? join(HELM_DIRECTORY, app, "sealed-values.yaml")
    : join(HELM_DIRECTORY, "folklore", `${app}-sealed-values.yaml`);

  // JSON is valid YAML, and this avoids a YAML dependency.
  writeFileSync(
    file,
    `# Made by scripts/seal-folklore-secrets.mjs\n${JSON.stringify(values, null, 2)}\n`,
  );
  console.log(`Wrote ${file}\n`);
}

function collectData(
  { required = [], optional = [], files = {}, renamed = {}, fixed = {} },
  problems,
) {
  const data = {};
  const settings = [...required, ...optional].map((name) => [name, name]);

  for (const [key, name] of [...settings, ...Object.entries(renamed)]) {
    const value = env[name];

    if (value) {
      if (/\b(localhost|127\.0\.0\.1)\b/.test(value)) {
        problems.add(
          `${name} points to this computer, which the cluster can't reach`,
        );
      }

      // Temporal reads its certificate as a PEM file, which .env may hold as base64 or with escaped newlines.
      const isBase64Certificate = key === "ca.crt" && !value.includes("BEGIN");

      data[key] = isBase64Certificate
        ? value
        : encode(key === "ca.crt" ? value.replaceAll("\\n", "\n") : value);
    } else if (!optional.includes(name)) {
      problems.add(`${name} is missing or empty`);
    }
  }

  for (const [key, value] of Object.entries(fixed)) {
    data[key] = encode(value);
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
  const secret = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name, namespace: NAMESPACE },
    data,
  };
  const result = spawnSync("ssh", [env.KUBESEAL_SSH_HOST, KUBESEAL], {
    input: JSON.stringify(secret),
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  });

  if (result.status !== 0) {
    console.error(`kubeseal failed for ${name}`);
    process.exit(1);
  }

  return JSON.parse(result.stdout).spec.encryptedData;
}
