# Security

Please report vulnerabilities privately to security@lunemira.com (or open a GitHub security advisory) rather than a public issue. We aim to respond within 72 hours.

In scope: authentication and session handling, project access control, the compile sandbox, the agent's MCP grant, and the ontology token API. See docs/SELF_HOSTING.md#security-notes for the threat model.

## Supply chain checks

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/miraleaf/miraleaf/badge)](https://scorecard.dev/viewer/?uri=github.com/miraleaf/miraleaf)

The [workflow](workflows/scorecard.yml) publishes a report on changes to `main` and once a week. Open the report to see the commit assessed and the result of each check. The score measures repository practices and does not certify the application.
