# TASKEY Finance & Tasks

## Your workspace

TASKEY starts with empty tasks, checklists, reminders, and transactions so you can enter your own information. Dashboard and analytics charts are calculated from your records and show empty states until you have data. Known sample records from earlier versions are removed when workspace data is loaded.

## Offline use

The Windows app stores and runs locally, so tasks, checklists, reminders, backups, and trash remain available without internet. Reminder alerts require the app to be running; allow Windows notifications when prompted. Personal account sync and optional Team sync require internet.

The browser dashboard caches its app shell after the first connected visit and then works offline from the same browser and device. Keep the local web server running to open the localhost dashboard. Browser storage is separate from the encrypted Windows app storage.

## Mobile apps

Native Android APK and iOS IPA build support has been removed from this project. TASKEY remains available as a Windows desktop app and in a web browser.

**Trash & recovery** is opened from the trash icon in the top bar. **Analytics**, **Repeated reminders**, **Backup & restore**, and **Local data storage** are available under **Settings**; open **Team workspace** directly from the sidebar.

## Supabase cloud sync and Team workspace

Supabase account sync covers tasks, checklists, daily tasks, reminders, finance transactions, trash, profile, and theme preferences across TASKEY pages and devices. Personal vault rows are isolated by Supabase row-level security. Personal cloud data is not end-to-end encrypted, so Supabase project administrators can access it. Team workspace records remain a separate encrypted shared vault.

1. Create a Supabase project and run the latest [`supabase/schema.sql`](./supabase/schema.sql) in its SQL Editor. Re-run it for an existing project to add the personal cloud vault.
2. In TASKEY → **Team workspace** (sidebar), enter the HTTPS project URL and public anon/publishable key, then choose **Save & verify project**. Never use a service-role key. This connects to an existing Supabase project; create the project in Supabase first.
3. In the Team workspace, create or sign in to a TASKEY account. If email confirmation is enabled, confirm the email and then sign in.
4. On first sign-in, TASKEY merges this device’s existing records with your account’s cloud data. Later changes sync automatically; offline edits sync when the app reconnects. Version conflicts merge changes using the last synced snapshot as a baseline. Each personal account vault is limited to 4 MB.
5. To share work with teammates, create a Team workspace using a shared passphrase of at least 12 characters. It starts with an empty Team task list; personal checklists and finance records are not copied into the Team vault. Share the displayed invitation code and passphrase over separate secure channels.
6. Teammates connect the same project, sign in with their own TASKEY accounts, enter the invite code and passphrase, and download the shared workspace.

The workspace owner can promote joined members to admin, change them back to members, and transfer ownership. The previous owner becomes an admin after a transfer. The Team dashboard supports projects, assigned tasks with dates, priorities, labels, subtasks, comments, attachments, recurring schedules, team calendar, activity history, and team-scoped reports. Owners and admins can assign tasks to one or multiple joined members. Group-assigned tasks share one completion state; members see tasks assigned to them. Deadline reminders use TASKEY's existing reminder scheduler and only notify assigned members. Team exports produce CSV, XLSX, or a print-ready report for saving as PDF. Attachments are embedded in the encrypted vault (2 MB per file, 5 MB combined).

The encrypted Team vault stores assigned Team tasks, their reminders, and Team project/activity data separately from personal checklists, finance records, and trash. Personal and Team records still use the app's local workspace store, and personal account sync remains a separate Supabase vault. Team data is encrypted on each device before it is sent to Supabase. The shared passphrase is not stored by TASKEY or Supabase; anyone who loses it cannot decrypt the shared workspace. Membership RLS protects the encrypted vault row, but roles are not per-task database permissions: any member who knows the passphrase can decrypt the shared Team snapshot. Concurrent sync changes are rejected rather than silently overwriting a teammate's newer version; download the latest workspace before continuing. Team vault changes refresh in realtime when Supabase Realtime is available; unsynced local edits are not replaced. Team sync is not active until a Supabase project is configured.

The current setup uses Team schema version 3 and personal schema version 1. Run the latest [`supabase/schema.sql`](./supabase/schema.sql) in the SQL Editor for an existing project before reconnecting; this enables the Team vault Realtime publication as well as admin roles and ownership transfer. It does not delete or migrate data from the earlier `plana_team_*` schema; existing projects keep those old tables, while new workspaces use the new schema.

## Backup and recovery

Open **Settings → Backup & restore** for the existing password-encrypted app backup and the separate Team workspace backup. Team backups contain the already-encrypted shared vault; they do not contain the shared passphrase and can only be restored to the same selected workspace. Before a Team restore, TASKEY syncs local changes, downloads a safety backup of the current vault, and asks for confirmation. Restoring requires the owner/admin role in the app and creates a new optimistic sync version; if another member changes the workspace during restore, the operation is rejected rather than overwriting that update. Team role checks are app-level controls, not server-enforced restore permissions. Personal records are preserved during Team restore.

The existing personal backup remains password-encrypted and includes records currently in **Trash & recovery**, so they can be restored with the rest of the app snapshot. Records permanently deleted from Trash are not included. Restoring a personal backup replaces the current app snapshot.

## Local data protection

The Windows desktop app stores its workspace in an encrypted file under Electron's per-user application data folder. The full file location is shown in **Settings → Local data storage**.

- On first launch, create a password with at least 12 characters. Existing app data on that PC is copied into encrypted storage and the old browser-storage keys are removed.
- The app asks for this password each time it starts. Use **Lock app now** in Settings to lock it before closing or leaving the PC.
- Data is encrypted with AES-256-GCM. A key is derived from the password using scrypt; the password itself is not saved.
- Profile photo, display name, email, and username are stored locally; desktop profile data is protected by the same encrypted storage.
- If the password is lost, the encrypted data cannot be recovered. Keep the password in a password manager.
- The browser-only version still uses browser storage and does not provide this desktop password protection.

The password protects data at rest while the app is locked. It does not protect data from malware running as your Windows user or someone accessing the app while it is unlocked. Do not store bank login credentials or payment-card secrets in the finance planner.
