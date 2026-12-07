## 1. Implementation
- [x] 1.1 Send the provisioning credential on `POST /pods` and require it whenever a pod or manager actor will be created, before any request.
- [x] 1.2 Map `401` and `503 provisioning_not_configured` on `POST /pods` to the provisioning-specific errors.
- [x] 1.3 Update the `sync-remote` skill and `CHANGELOG.md` under Unreleased.

## 2. Tests
- [x] 2.1 Unit and integration tests: the credential on `POST /pods`, a missing credential failing before any request, joining an existing manager sending no provisioning credential, and the pod-creation error hints.

## 3. Verification
- [x] 3.1 Run `pnpm check`, `pnpm build`, and `pnpm test`, then `reffy plan validate update-provision-pod-auth` and `reffy validate`.
