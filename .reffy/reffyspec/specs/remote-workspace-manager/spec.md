# remote-workspace-manager Specification

## Purpose
TBD - created by archiving change integrate-workspace-manager-and-backend-v2. Update Purpose after archive.

## Requirements

### Requirement: Workspace Manager Control Plane
The CLI SHALL treat the workspace manager actor as a distinct control-plane surface, persist its identity once per linkage file, and authenticate every manager request with the configured bearer token.

#### Scenario: Manager identity is required for control-plane operations
- **WHEN** a user runs any command that creates a workspace, resolves a workspace, registers a project, lists project registrations, deletes a workspace, or rotates the manager token
- **THEN** the CLI requires manager identity (`pod_name` and `actor_id`) to be configured in the linkage file or supplied through CLI flags
- **AND** the CLI requires `PASEO_ENDPOINT` and `PASEO_TOKEN` to be present in environment configuration
- **AND** every manager request carries an `Authorization: Bearer ${PASEO_TOKEN}` header

#### Scenario: Manager identity is shared across workspace targets
- **WHEN** a linkage file contains workspace backend identities for multiple workspace ids
- **THEN** the CLI uses a single manager identity from the linkage file for control-plane calls across those workspace targets
- **AND** the CLI authenticates those calls with the same `PASEO_TOKEN` value
- **AND** the CLI does not require a separate manager identity or separate token per workspace id

#### Scenario: Manager identity or required environment is missing
- **WHEN** a control-plane command runs without configured manager identity
- **OR** without `PASEO_ENDPOINT` or `PASEO_TOKEN` in environment configuration
- **THEN** the command fails clearly before issuing any network request
- **AND** the output explains how to configure manager identity through `reffy remote init` and how to supply the missing environment variables

### Requirement: Workspace Lifecycle Through The Manager
The CLI SHALL provide explicit commands for creating and resolving a workspace through the manager actor.

#### Scenario: Workspace create provisions a backend actor
- **WHEN** a user runs `reffy remote workspace create <workspace-id>` against a configured manager
- **THEN** the CLI calls `POST /pods/{pod}/actors/{manager_actor_id}/workspaces` with the workspace id and optional metadata
- **AND** the CLI persists the returned workspace backend identity under the workspace id in the linkage file
- **AND** the output reports the created workspace id and its workspace backend identity

#### Scenario: Workspace create encounters an existing workspace
- **WHEN** the manager responds with `409 workspace already exists`
- **THEN** the CLI recovers by resolving the workspace through the manager
- **AND** the CLI persists the resolved workspace backend identity in the linkage file
- **AND** the output indicates that the workspace was reused rather than created

#### Scenario: Workspace get refreshes local backend identity
- **WHEN** a user runs `reffy remote workspace get <workspace-id>` against a configured manager
- **THEN** the CLI calls `GET /pods/{pod}/actors/{manager_actor_id}/workspaces/{workspace-id}`
- **AND** the CLI updates the persisted workspace backend identity in the linkage file when it differs from local state
- **AND** the output reports the resolved workspace id and its current workspace backend identity

#### Scenario: Workspace lookup fails for a missing workspace
- **WHEN** the manager responds with `404 workspace not found`
- **THEN** the command fails clearly
- **AND** the output tells the user to create the workspace through `reffy remote workspace create` before retrying

### Requirement: Project Registration Through The Manager
The CLI SHALL register a local `project_id` for a selected workspace through the manager before that project can import into the workspace backend.

#### Scenario: Project register is explicit
- **WHEN** a user runs `reffy remote project register` for a selected workspace id
- **THEN** the CLI calls `POST /pods/{pod}/actors/{manager_actor_id}/workspaces/{workspace-id}/projects/{project-id}` with the local `project_id`
- **AND** the CLI treats a `409 project already registered` response as a successful registration outcome
- **AND** the output reports whether the registration was newly created or already present

#### Scenario: Project register is required before import
- **WHEN** a user runs `reffy remote push` for a selected workspace id
- **AND** the local `project_id` is not yet registered for that workspace on the manager
- **THEN** the CLI registers the project through the manager before issuing the import call
- **AND** the registration step is reported as part of the push output

#### Scenario: Project list inspects registrations
- **WHEN** a user runs `reffy remote project list` for a selected workspace id
- **THEN** the CLI calls `GET /pods/{pod}/actors/{manager_actor_id}/workspaces/{workspace-id}/projects`
- **AND** the output lists registered project ids and any registration metadata returned by the manager

#### Scenario: Project register fails for a missing workspace
- **WHEN** the manager responds with `404 workspace not found` for a registration call
- **THEN** the command fails clearly
- **AND** the output tells the user to create the workspace through `reffy remote workspace create` before registering a project

### Requirement: Workspace Deletion Through The Manager
The CLI SHALL provide a destructive command for deleting a workspace through the manager actor and SHALL keep local linkage state consistent with the deletion outcome.

#### Scenario: Workspace delete tears down the workspace target
- **WHEN** a user runs `reffy remote workspace delete <workspace-id> --yes` against a configured manager
- **THEN** the CLI calls `DELETE /pods/{pod}/actors/{manager_actor_id}/workspaces/{workspace-id}`
- **AND** the CLI removes the workspace entry from `targets` in the local linkage file on a successful response
- **AND** the output reports the deleted workspace id and confirms local linkage state was cleaned up

#### Scenario: Workspace delete requires explicit confirmation
- **WHEN** a user runs `reffy remote workspace delete <workspace-id>` without `--yes`
- **THEN** the command fails clearly without making a network call
- **AND** the output explains that workspace deletion is destructive, removes shared workspace state, and requires `--yes` to proceed

#### Scenario: Workspace delete recovers when the workspace is already gone
- **WHEN** the manager responds with `404 workspace not found` to a delete request
- **THEN** the CLI treats the response as a successful deletion outcome
- **AND** the CLI removes any local linkage entry for that workspace id
- **AND** the output indicates that the workspace was already absent on the manager

### Requirement: Manager-Mediated Recovery
The CLI SHALL use the manager actor to recover lost or stale workspace backend identity in the linkage file.

#### Scenario: Workspace backend identity is missing locally
- **WHEN** a user runs `reffy remote push` or `reffy remote status` for a selected workspace id
- **AND** the linkage file does not contain workspace backend identity for that workspace id
- **THEN** the CLI resolves the workspace through the manager and refreshes the linkage file
- **AND** the CLI continues with the requested operation only after persisting the recovered identity

#### Scenario: Workspace backend identity is stale
- **WHEN** the workspace backend actor returns an identity envelope that does not match the persisted workspace backend identity for the selected workspace id
- **THEN** the CLI calls the manager to confirm the current workspace backend identity
- **AND** the CLI either refreshes the linkage file with the manager's current identity and retries, or fails with reinitialization guidance when the manager itself reports the workspace as missing

### Requirement: One-Time Manager Token Issuance
The CLI SHALL surface the manager bearer token returned during fresh provisioning exactly once and SHALL never persist it to disk.

#### Scenario: Provisioning prints the token once in text mode
- **WHEN** a user runs `reffy remote init --provision`
- **AND** the manager backend mints and returns a bearer token
- **THEN** the CLI prints the token in a clearly delimited block in text mode
- **AND** the surrounding output explicitly states that the token will not be shown again and must be saved to a secret store
- **AND** the CLI does not write the token to any file under `.reffy/` or anywhere else on disk

#### Scenario: Provisioning surfaces the token once in JSON mode
- **WHEN** a user runs `reffy remote init --provision --output json`
- **AND** the manager backend mints and returns a bearer token
- **THEN** the JSON payload includes the token under a `manager_token` field
- **AND** the JSON payload includes a flag or note indicating that the token is one-time output and was not persisted

#### Scenario: Joining an existing manager requires the operator-supplied token
- **WHEN** a user runs `reffy remote init` against an existing manager without `--provision`
- **AND** the operator has set `PASEO_TOKEN` in environment configuration
- **THEN** the CLI uses the supplied token for every manager and workspace backend request
- **AND** the CLI does not call any backend route that retrieves an existing token

### Requirement: Manager Token Rotation
The CLI SHALL provide a `reffy remote token rotate` subcommand that requests a fresh bearer token from the manager and surfaces it once for the operator to capture.

#### Scenario: Token rotate replaces the active token
- **WHEN** a user runs `reffy remote token rotate`
- **AND** environment configuration provides the current valid `PASEO_TOKEN`
- **THEN** the CLI calls the manager rotation route with the current token
- **AND** the CLI prints the new token once with the same one-time guidance used during provisioning
- **AND** the CLI does not persist the new token to disk
- **AND** subsequent CLI requests fail until the operator updates `PASEO_TOKEN` in environment configuration

#### Scenario: Token rotate requires confirmation
- **WHEN** a user runs `reffy remote token rotate` without `--yes`
- **THEN** the command fails clearly without making a network call
- **AND** the output explains that rotation invalidates the currently shared token across every consumer of this manager and requires `--yes` to proceed

#### Scenario: Backend rotation route is not available
- **WHEN** the manager backend does not yet expose a token rotation route
- **THEN** the CLI fails with a clear message that the rotation route is not deployed on the linked manager
- **AND** the output advises the operator to coordinate a Paseo backend update before retrying

### Requirement: Bearer Token Aware Manager Errors
The CLI SHALL surface authorization failures from the manager actor with a single shared message that names `PASEO_TOKEN` as the likely cause, and SHALL surface pod creation and manager actor creation failures with provisioning-specific messages that name `PASEO_PROVISIONING_TOKEN` instead.

#### Scenario: Manager rejects authorization
- **WHEN** any manager route returns `401 Unauthorized` to a CLI request
- **AND** the request was not a pod creation request (`POST /pods`) or a manager actor creation request (`POST /pods/{pod}/actors`)
- **THEN** the command fails clearly
- **AND** the output identifies authorization as the failure mode
- **AND** the output names `PASEO_TOKEN` as the likely cause and advises confirming the value against the team secret store

#### Scenario: Paseo rejects the provisioning credential
- **WHEN** `POST /pods` or `POST /pods/{pod}/actors` returns `401 Unauthorized`
- **THEN** the command fails clearly
- **AND** the output states that Paseo rejected the provisioning credential and advises checking that `PASEO_PROVISIONING_TOKEN` matches the deployment's provisioning secret
- **AND** the output does not name `PASEO_TOKEN` as the cause

#### Scenario: Deployment has no provisioning credential configured
- **WHEN** `POST /pods` or `POST /pods/{pod}/actors` returns `503` with a JSON body whose `error.code` is `provisioning_not_configured`
- **THEN** the command fails clearly
- **AND** the output states that the Paseo deployment has no provisioning credential configured and that the operator must set `PASEO_PROVISIONING_TOKEN` as a Worker secret before managers can be created
- **AND** a `503` body that is not valid JSON does not cause a secondary parsing error

### Requirement: Provisioning Credential For Manager Creation
The CLI SHALL authenticate pod creation and manager actor creation with the deployment provisioning credential `PASEO_PROVISIONING_TOKEN`, require it only when a pod or a manager actor will be created, confine it to those creation requests, and never persist it.

#### Scenario: Provisioning sends the credential on pod and actor creation
- **WHEN** a user runs `reffy remote init --provision`
- **AND** no manager actor id is supplied through `--manager-actor`, `PASEO_MANAGER_ACTOR`, or the linkage file
- **AND** `PASEO_PROVISIONING_TOKEN` is present in environment configuration
- **THEN** the CLI calls `POST /pods`, when a pod must be created, with an `Authorization: Bearer ${PASEO_PROVISIONING_TOKEN}` header
- **AND** the CLI calls `POST /pods/{pod}/actors` with the same header

#### Scenario: Provisioning credential is missing
- **WHEN** a user runs `reffy remote init --provision` that would create a pod or a manager actor
- **AND** `PASEO_PROVISIONING_TOKEN` is absent or blank in environment configuration
- **THEN** the command fails before issuing any network request
- **AND** the output explains that creating a Paseo manager actor requires `PASEO_PROVISIONING_TOKEN`, that the Paseo operator holds it, that it can be added to `.env` or exported, and that the CLI never persists it

#### Scenario: Joining an existing manager does not require the provisioning credential
- **WHEN** a user runs `reffy remote init` with a manager pod and actor id supplied through flags, environment, or the linkage file
- **THEN** the CLI does not require `PASEO_PROVISIONING_TOKEN`
- **AND** the CLI does not send `PASEO_PROVISIONING_TOKEN` on any request even when it is present in environment configuration

#### Scenario: Provisioning credential is confined and never persisted
- **WHEN** the CLI resolves `PASEO_PROVISIONING_TOKEN`
- **THEN** it reads the value from environment configuration (shell, auto-loaded `.env`, or `--env-file`, with exported shell variables taking precedence) and trims it
- **AND** it sends the value only on `POST /pods` and `POST /pods/{pod}/actors`
- **AND** it never logs the value or writes it to `.reffy/state/remote.json` or anywhere else on disk

#### Scenario: Credentials never substitute for each other
- **WHEN** either `PASEO_TOKEN` or `PASEO_PROVISIONING_TOKEN` is missing
- **THEN** the CLI does not fall back to the other variable for the missing credential's purpose

### Requirement: Application Descriptor On Manager Creation
The CLI SHALL send an application descriptor nested inside `config` whenever `reffy remote init --provision` creates a manager actor, so the resulting Paseo application registers with a name, description, and, when resolvable, an owner.

#### Scenario: Provisioning sends a descriptor with default values
- **WHEN** a user runs `reffy remote init --provision` for workspace id `<ws>` and a manager actor is created
- **THEN** the `POST /pods/{pod}/actors` body includes `config.application` with `name` set to `<ws>` and `description` set to `Reffy workspace backend for <ws>`
- **AND** the body does not include an `application` block beside `config`
- **AND** the descriptor does not include an `id` or any field other than `name`, `description`, and `owner`

#### Scenario: Label and explicit flags override descriptor defaults
- **WHEN** `--label TEXT` is supplied and `--description` is not
- **THEN** the descriptor `description` is `TEXT`
- **AND** an explicit `--name` or `--description` takes precedence over the defaults

#### Scenario: Owner resolution order
- **WHEN** the CLI builds a descriptor for manager creation
- **THEN** it sets `owner` from `--owner` when supplied
- **AND** otherwise from `PASEO_APPLICATION_OWNER` in environment configuration
- **AND** otherwise from the repository's `git config user.email`
- **AND** omits `owner` when none of these yields a non-empty value

#### Scenario: Invalid descriptor values fail before any request
- **WHEN** a resolved descriptor has a `name` outside 1–200 characters, a `description` over 2000 characters, or an `owner` outside 1–256 characters
- **THEN** the command fails before issuing any network request and names the offending field

#### Scenario: Init reports and records the application
- **WHEN** manager creation succeeds and the response includes an `application` object
- **THEN** `remote init` output includes the descriptor that was sent and the stored application, in text and JSON modes
- **AND** the CLI persists the returned `application.id` as `application_id` in `.reffy/state/remote.json`

#### Scenario: Joining an existing manager sends no descriptor
- **WHEN** `reffy remote init` runs with a manager actor id supplied through `--manager-actor`, `PASEO_MANAGER_ACTOR`, or the linkage file
- **THEN** the CLI creates no manager actor and sends no application descriptor
- **AND** the CLI keeps a previously persisted `application_id` only when the manager identity is unchanged

### Requirement: Application Descriptor Inspection And Update
The CLI SHALL provide `reffy remote application get` and `reffy remote application set` to read and update the configured manager's application descriptor with the manager token.

#### Scenario: Application get reads the descriptor
- **WHEN** a user runs `reffy remote application get` against a configured manager
- **THEN** the CLI calls `GET /pods/{pod}/actors/{manager_actor_id}/application` with `Authorization: Bearer ${PASEO_TOKEN}`
- **AND** the output reports the application's `id`, `name`, `description`, and `owner`
- **AND** the CLI records the returned `id` as `application_id` in the linkage file

#### Scenario: Application set merges supplied fields
- **WHEN** a user runs `reffy remote application set` with one or more of `--name`, `--description`, `--owner`
- **THEN** the CLI calls `PUT /pods/{pod}/actors/{manager_actor_id}/application` with only the supplied fields and `Authorization: Bearer ${PASEO_TOKEN}`
- **AND** the output reports the updated descriptor

#### Scenario: Application set without fields
- **WHEN** a user runs `reffy remote application set` without `--name`, `--description`, or `--owner`
- **THEN** the command fails before issuing any network request and lists the accepted flags
