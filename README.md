# TASKEY Finance & Tasks

## Your workspace

TASKEY starts with empty tasks, checklists, reminders, and transactions so you can enter your own information. Dashboard and analytics charts are calculated from your records and show empty states until you have data. Known sample records from earlier versions are removed when workspace data is loaded.

## Offline use

The Windows app stores and runs locally, so tasks, checklists, reminders, backups, and trash remain available without internet. Reminder alerts require the app to be running; allow Windows notifications when prompted. Team sync requires internet.

The browser dashboard caches its app shell after the first connected visit and then works offline from the same browser and device. Keep the local web server running to open the localhost dashboard. Browser storage is separate from the encrypted Windows app storage.

## Mobile apps

Native Android APK and iOS IPA build support has been removed from this project. TASKEY remains available as a Windows desktop app and in a web browser.

**Trash & recovery** is opened from the trash icon in the top bar. **Analytics**, **Repeated reminders**, and **Team workspace** are available under **Settings**.

## Team workspace setup

Team sync is optional and requires your own Supabase project. Create the project in Supabase first; TASKEY saves and verifies its project URL and public anon/publishable key but does not provision cloud projects:

1. Create a Supabase project and run [`supabase/schema.sql`](./supabase/schema.sql) in its SQL Editor.
2. In TASKEY → **Settings** → **Team workspace**, enter the HTTPS project URL and public anon/publishable key. Never use a service-role key.
3. Save the project connection. TASKEY checks the new Team workspace schema and enables sign-in and account creation only after that check succeeds.
4. Create or sign into a Supabase account. Supabase email confirmation may need to be completed before the first sign-in, depending on the project’s Auth settings.
5. Create a team, choose a shared passphrase of at least 12 characters, then share the displayed invitation code and passphrase with teammates over a separate secure channel.
6. Teammates configure the same project, create/sign into their own account, enter the invite code and passphrase, and download the shared workspace.

The workspace owner can promote joined members to admin, change them back to members, and transfer ownership. The previous owner becomes an admin after a transfer. Owners and admins can assign tasks to other joined members in **Team task manager**; owners and admins see team assignments on the Dashboard, while members see their own assignments and can complete them. Assignments are part of the shared encrypted workspace, so all members who know its passphrase can decrypt the shared data. These roles govern team-management controls; they are not per-task database permissions, and any member with the shared passphrase can decrypt the full snapshot. Team data is encrypted on each device before it is sent to Supabase. The shared passphrase is not stored by TASKEY or Supabase; anyone who loses it cannot decrypt the shared workspace. Concurrent sync changes are rejected rather than silently overwriting a teammate's newer version; download the latest workspace before continuing. Team sync is not active until a Supabase project is configured.

The current setup uses schema version 2 with the `taskey_team_*` tables and RPC functions. If you have already installed an earlier version of this schema, run the latest [`supabase/schema.sql`](./supabase/schema.sql) again to enable admin roles and ownership transfer. It does not delete or migrate data from the earlier `plana_team_*` schema; existing projects keep those old tables, while new workspaces use the new schema.

## Backup and recovery

Use **Backup & restore** to export or import a password-encrypted backup. Backups include records currently in **Trash & recovery**, so they can be restored along with the rest of the workspace. Records permanently deleted from Trash are not included. Restoring replaces the current workspace.

## Local data protection

The Windows desktop app stores its workspace in an encrypted file under Electron's per-user application data folder. The full file location is shown in **Settings → Local data security**.

- On first launch, create a password with at least 12 characters. Existing app data on that PC is copied into encrypted storage and the old browser-storage keys are removed.
- The app asks for this password each time it starts. Use **Lock app now** in Settings to lock it before closing or leaving the PC.
- Data is encrypted with AES-256-GCM. A key is derived from the password using scrypt; the password itself is not saved.
- Profile photo, display name, email, and username are stored locally; desktop profile data is protected by the same encrypted storage.
- If the password is lost, the encrypted data cannot be recovered. Keep the password in a password manager.
- The browser-only version still uses browser storage and does not provide this desktop password protection.

The password protects data at rest while the app is locked. It does not protect data from malware running as your Windows user or someone accessing the app while it is unlocked. Do not store bank login credentials or payment-card secrets in the finance planner.
