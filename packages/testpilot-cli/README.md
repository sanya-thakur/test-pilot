# TestPilot CLI

Run a configured Node project test command locally in a Docker sandbox against a generated CSV or JSON artifact.

```bash
npm install
npx testpilot init
# edit testpilot.config.json
npx testpilot run --dataset=../generated.csv
```

The CLI never executes project code directly on the host. It uses a temporary Docker container with network disabled, read-only project/data mounts, no forwarded environment variables, CPU/memory/process limits, and a timeout.
