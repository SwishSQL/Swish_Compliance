/*
 * Several files per SOP.
 *
 * Until now a SOP held ONE file, in sops.attachment_data_url / _name / _mime.
 * dbo.sop_attachments holds any number of files per SOP (each up to 10 MB,
 * stored as a base64 data URL like every other attachment in the app) and is
 * now the only place the app reads and writes SOP files.
 *
 *  - sop_id has no FK, like sop_approvals and sop_feedback, so deleting a SOP
 *    keeps working with trg_sops_on_delete; the app deletes a SOP's files in
 *    the same transaction as the SOP (src/lib/admin/deleteEntity.ts).
 *  - uploaded_by has no FK, so deleting a user is never blocked by a file.
 *  - Every existing single attachment is copied in as that SOP's first file.
 *    The old sops.attachment_* columns are left exactly as they were (nothing
 *    is deleted); the app no longer reads or writes them.
 *
 * Additive only. Safe to run more than once: a SOP that already has files in
 * the new table is not copied again.
 */
IF OBJECT_ID(N'dbo.sop_attachments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sop_attachments (
    id           INT IDENTITY(1,1) NOT NULL,
    sop_id       INT NOT NULL,
    file_name    NVARCHAR(400) NOT NULL,
    file_mime    NVARCHAR(200) NULL,
    file_size    INT NULL,
    data_url     NVARCHAR(MAX) NOT NULL,
    uploaded_by  INT NULL,
    uploaded_at  DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_sop_attachments_uploaded_at DEFAULT SYSUTCDATETIME(),
    CONSTRAINT sop_attachments_pkey PRIMARY KEY (id)
  );
  CREATE INDEX idx_sop_attachments_sop ON dbo.sop_attachments (sop_id, uploaded_at);
END
GO

INSERT INTO dbo.sop_attachments (sop_id, file_name, file_mime, file_size, data_url, uploaded_by, uploaded_at)
SELECT s.id,
       LEFT(COALESCE(NULLIF(s.attachment_name, N''), N'attachment'), 400),
       LEFT(s.attachment_mime, 200),
       NULL,
       s.attachment_data_url,
       COALESCE(s.created_by, s.owner_id),
       s.updated_at
FROM dbo.sops s
WHERE s.attachment_data_url IS NOT NULL
  AND LEN(s.attachment_data_url) > 0
  AND NOT EXISTS (SELECT 1 FROM dbo.sop_attachments a WHERE a.sop_id = s.id);
GO
