/*
 * Risk Management module (docs: SWiSH 02 - Risk Management).
 *
 *  - risk_config            one row: matrix size, rating bands, tolerance,
 *                           likelihood / impact labels (configurable).
 *  - risks                  the register. Inherent, target and the LAST
 *                           APPROVED residual score are stored separately;
 *                           residual only changes through an approved
 *                           assessment.
 *  - risk_assessments       initial assessment + every reassessment, with
 *                           rationale, evidence and approval decision. Never
 *                           deleted: prior approved assessments stay.
 *  - risk_controls          risk <-> control, many-to-many (a control can
 *                           support several risks).
 *  - risk_sops              direct risk <-> SOP links (SOPs inherited
 *                           through linked controls are derived, not stored).
 *  - risk_treatments        mitigation / acceptance / avoidance / transfer
 *                           plans with owner, deadline, decision, approval,
 *                           verification.
 *  - risk_capas             CAPAs linked to a risk (optionally to one of its
 *                           treatments). The CAPA itself stays in the
 *                           existing corrective_actions workflow.
 *  - risk_indicators        KRIs / KCIs: definition, owner, frequency, unit,
 *                           threshold direction and value.
 *  - risk_indicator_observations   the measurement history.
 *  - risk_incidents + risk_incident_risks   incidents linked to risks.
 *  - risk_files             evidence attached to assessments, treatments,
 *                           observations and incidents.
 *  - risk_history           append-only change log per risk.
 *
 * Nothing existing is altered. Additive only. Safe to run more than once.
 * No FKs to users / departments / controls / CAPAs: those tables use
 * INSTEAD OF DELETE triggers (sql/001); orphaned ids render as "—".
 */

IF OBJECT_ID(N'dbo.risk_config', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_config (
    id                 INT NOT NULL CONSTRAINT DF_risk_config_id DEFAULT 1,
    scale              INT NOT NULL CONSTRAINT DF_risk_config_scale DEFAULT 5,
    moderate_min       INT NOT NULL CONSTRAINT DF_risk_config_moderate DEFAULT 5,
    high_min           INT NOT NULL CONSTRAINT DF_risk_config_high DEFAULT 10,
    critical_min       INT NOT NULL CONSTRAINT DF_risk_config_critical DEFAULT 17,
    tolerance_max      INT NOT NULL CONSTRAINT DF_risk_config_tolerance DEFAULT 9,
    likelihood_labels  NVARCHAR(MAX) NULL,
    impact_labels      NVARCHAR(MAX) NULL,
    review_months      INT NOT NULL CONSTRAINT DF_risk_config_review DEFAULT 6,
    updated_by         INT NULL,
    updated_at         DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_config_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_config_pkey PRIMARY KEY (id),
    CONSTRAINT risk_config_single CHECK (id = 1),
    CONSTRAINT risk_config_scale_chk CHECK (scale BETWEEN 3 AND 10),
    CONSTRAINT risk_config_bands_chk CHECK (
      moderate_min >= 2 AND high_min > moderate_min AND critical_min > high_min
      AND critical_min <= scale * scale),
    CONSTRAINT risk_config_tolerance_chk CHECK (tolerance_max BETWEEN 1 AND scale * scale),
    CONSTRAINT risk_config_review_chk CHECK (review_months BETWEEN 1 AND 36),
    CONSTRAINT risk_config_labels_json CHECK (
      (likelihood_labels IS NULL OR ISJSON(likelihood_labels) = 1)
      AND (impact_labels IS NULL OR ISJSON(impact_labels) = 1))
  );
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.risk_config WHERE id = 1)
  INSERT INTO dbo.risk_config (id, likelihood_labels, impact_labels)
  VALUES (1,
    N'["Rare","Unlikely","Possible","Likely","Almost certain"]',
    N'["Minor","Moderate","Major","Severe","Critical"]');
GO

IF OBJECT_ID(N'dbo.risks', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risks (
    id                    INT IDENTITY(1,1) NOT NULL,
    code                  NVARCHAR(40) NULL,
    title                 NVARCHAR(255) NOT NULL,
    category              NVARCHAR(60) NOT NULL,
    department_id         INT NULL,
    owner_id              INT NULL,
    scope                 NVARCHAR(500) NULL,
    business_process      NVARCHAR(255) NULL,
    cause                 NVARCHAR(MAX) NULL,
    event_description     NVARCHAR(MAX) NULL,
    consequence           NVARCHAR(MAX) NULL,
    status                NVARCHAR(20) NOT NULL CONSTRAINT DF_risks_status DEFAULT N'draft',
    inherent_likelihood   INT NOT NULL,
    inherent_impact       INT NOT NULL,
    target_likelihood     INT NOT NULL,
    target_impact         INT NOT NULL,
    -- Last APPROVED residual; NULL until the first assessment is approved.
    residual_likelihood   INT NULL,
    residual_impact       INT NULL,
    residual_assessment_id INT NULL,
    residual_approved_at  DATETIMEOFFSET(3) NULL,
    next_review_date      DATE NULL,
    created_by            INT NULL,
    created_at            DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risks_created DEFAULT SYSUTCDATETIME(),
    updated_at            DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risks_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risks_pkey PRIMARY KEY (id),
    CONSTRAINT risks_status_chk CHECK (status IN (N'draft', N'active', N'closed')),
    CONSTRAINT risks_scores_chk CHECK (
      inherent_likelihood BETWEEN 1 AND 10 AND inherent_impact BETWEEN 1 AND 10
      AND target_likelihood BETWEEN 1 AND 10 AND target_impact BETWEEN 1 AND 10
      AND ((residual_likelihood IS NULL AND residual_impact IS NULL)
           OR (residual_likelihood IS NOT NULL AND residual_impact IS NOT NULL
               AND residual_likelihood BETWEEN 1 AND 10 AND residual_impact BETWEEN 1 AND 10)))
  );
  CREATE INDEX idx_risks_department ON dbo.risks (department_id);
  CREATE INDEX idx_risks_owner ON dbo.risks (owner_id);
END
GO

IF OBJECT_ID(N'dbo.risk_assessments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_assessments (
    id             INT IDENTITY(1,1) NOT NULL,
    risk_id        INT NOT NULL,
    kind           NVARCHAR(20) NOT NULL,
    likelihood     INT NULL,
    impact         INT NULL,
    rationale      NVARCHAR(MAX) NULL,
    evidence_note  NVARCHAR(MAX) NULL,
    status         NVARCHAR(20) NOT NULL CONSTRAINT DF_risk_assessments_status DEFAULT N'draft',
    -- What prompted it: manual, treatment_verified, capa_closed,
    -- audit_failed, indicator_breach, incident, scheduled.
    source         NVARCHAR(30) NOT NULL CONSTRAINT DF_risk_assessments_source DEFAULT N'manual',
    source_ref     NVARCHAR(255) NULL,
    source_href    NVARCHAR(255) NULL,
    created_by     INT NULL,
    created_at     DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_assessments_created DEFAULT SYSUTCDATETIME(),
    submitted_by   INT NULL,
    submitted_at   DATETIMEOFFSET(3) NULL,
    decided_by     INT NULL,
    decided_at     DATETIMEOFFSET(3) NULL,
    decision_note  NVARCHAR(MAX) NULL,
    CONSTRAINT risk_assessments_pkey PRIMARY KEY (id),
    CONSTRAINT risk_assessments_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id),
    CONSTRAINT risk_assessments_kind_chk CHECK (kind IN (N'initial', N'reassessment')),
    CONSTRAINT risk_assessments_status_chk CHECK (status IN (N'draft', N'pending', N'approved', N'returned')),
    CONSTRAINT risk_assessments_score_chk CHECK (
      (likelihood IS NULL AND impact IS NULL)
      OR (likelihood IS NOT NULL AND impact IS NOT NULL
          AND likelihood BETWEEN 1 AND 10 AND impact BETWEEN 1 AND 10)),
    -- Only a scored assessment can be submitted or approved.
    CONSTRAINT risk_assessments_scored_chk CHECK (
      status IN (N'draft', N'returned') OR (likelihood IS NOT NULL AND impact IS NOT NULL))
  );
  CREATE INDEX idx_risk_assessments_risk ON dbo.risk_assessments (risk_id, status);
END
GO

IF OBJECT_ID(N'dbo.risk_controls', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_controls (
    risk_id     INT NOT NULL,
    control_id  INT NOT NULL,
    note        NVARCHAR(500) NULL,
    created_by  INT NULL,
    created_at  DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_controls_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_controls_pkey PRIMARY KEY (risk_id, control_id),
    CONSTRAINT risk_controls_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id)
  );
  CREATE INDEX idx_risk_controls_control ON dbo.risk_controls (control_id);
END
GO

IF OBJECT_ID(N'dbo.risk_sops', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_sops (
    risk_id     INT NOT NULL,
    sop_id      INT NOT NULL,
    created_by  INT NULL,
    created_at  DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_sops_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_sops_pkey PRIMARY KEY (risk_id, sop_id),
    CONSTRAINT risk_sops_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id)
  );
END
GO

IF OBJECT_ID(N'dbo.risk_treatments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_treatments (
    id                   INT IDENTITY(1,1) NOT NULL,
    risk_id              INT NOT NULL,
    code                 NVARCHAR(40) NULL,
    title                NVARCHAR(255) NOT NULL,
    treatment_type       NVARCHAR(20) NOT NULL,
    owner_id             INT NULL,
    department_id        INT NULL,
    due_date             DATE NULL,
    expected_outcome     NVARCHAR(MAX) NULL,
    evidence_required    NVARCHAR(MAX) NULL,
    plan_detail          NVARCHAR(MAX) NULL,
    -- Transfer: who carries the risk (insurer, supplier, contract).
    transfer_party       NVARCHAR(255) NULL,
    status               NVARCHAR(30) NOT NULL CONSTRAINT DF_risk_treatments_status DEFAULT N'proposed',
    -- Who wrote the version now awaiting a decision (creator, or whoever
    -- resubmitted it). That person may not approve it.
    proposed_by          INT NULL,
    decision_note        NVARCHAR(MAX) NULL,
    decided_by           INT NULL,
    decided_at           DATETIMEOFFSET(3) NULL,
    progress_note        NVARCHAR(MAX) NULL,
    submitted_by         INT NULL,
    submitted_at         DATETIMEOFFSET(3) NULL,
    verification_note    NVARCHAR(MAX) NULL,
    verified_by          INT NULL,
    verified_at          DATETIMEOFFSET(3) NULL,
    created_by           INT NULL,
    created_at           DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_treatments_created DEFAULT SYSUTCDATETIME(),
    updated_at           DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_treatments_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_treatments_pkey PRIMARY KEY (id),
    CONSTRAINT risk_treatments_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id),
    CONSTRAINT risk_treatments_type_chk CHECK (treatment_type IN (N'mitigate', N'accept', N'avoid', N'transfer')),
    CONSTRAINT risk_treatments_status_chk CHECK (status IN (
      N'proposed', N'returned', N'approved', N'in_progress', N'pending_verification',
      N'verified', N'accepted', N'cancelled'))
  );
  CREATE INDEX idx_risk_treatments_risk ON dbo.risk_treatments (risk_id);
  CREATE INDEX idx_risk_treatments_owner ON dbo.risk_treatments (owner_id, status);
END
GO

IF OBJECT_ID(N'dbo.risk_capas', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_capas (
    risk_id       INT NOT NULL,
    capa_id       INT NOT NULL,
    treatment_id  INT NULL,
    created_by    INT NULL,
    created_at    DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_capas_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_capas_pkey PRIMARY KEY (risk_id, capa_id),
    CONSTRAINT risk_capas_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id)
  );
  CREATE INDEX idx_risk_capas_capa ON dbo.risk_capas (capa_id);
END
GO

IF OBJECT_ID(N'dbo.risk_indicators', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_indicators (
    id                 INT IDENTITY(1,1) NOT NULL,
    risk_id            INT NOT NULL,
    code               NVARCHAR(40) NULL,
    indicator_type     NVARCHAR(3) NOT NULL,
    name               NVARCHAR(255) NOT NULL,
    definition         NVARCHAR(MAX) NULL,
    control_id         INT NULL,
    owner_id           INT NULL,
    frequency          NVARCHAR(30) NOT NULL,
    unit               NVARCHAR(30) NULL,
    -- 'above': a value above the threshold is a breach; 'below': under it.
    direction          NVARCHAR(5) NOT NULL,
    threshold          DECIMAL(18,4) NOT NULL,
    is_active          BIT NOT NULL CONSTRAINT DF_risk_indicators_active DEFAULT 1,
    created_by         INT NULL,
    created_at         DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_indicators_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_indicators_pkey PRIMARY KEY (id),
    CONSTRAINT risk_indicators_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id),
    CONSTRAINT risk_indicators_type_chk CHECK (indicator_type IN (N'KRI', N'KCI')),
    CONSTRAINT risk_indicators_direction_chk CHECK (direction IN (N'above', N'below'))
  );
END
GO

IF OBJECT_ID(N'dbo.risk_indicator_observations', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_indicator_observations (
    id             INT IDENTITY(1,1) NOT NULL,
    indicator_id   INT NOT NULL,
    observed_on    DATE NOT NULL,
    value          DECIMAL(18,4) NOT NULL,
    -- Breach is decided once, against the threshold in force at the time.
    threshold_at   DECIMAL(18,4) NOT NULL,
    is_breach      BIT NOT NULL,
    note           NVARCHAR(MAX) NULL,
    recorded_by    INT NULL,
    created_at     DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_obs_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_indicator_observations_pkey PRIMARY KEY (id),
    CONSTRAINT risk_obs_indicator_fk FOREIGN KEY (indicator_id) REFERENCES dbo.risk_indicators (id)
  );
  CREATE INDEX idx_risk_obs_indicator ON dbo.risk_indicator_observations (indicator_id, observed_on DESC, id DESC);
END
GO

IF OBJECT_ID(N'dbo.risk_incidents', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_incidents (
    id             INT IDENTITY(1,1) NOT NULL,
    code           NVARCHAR(40) NULL,
    title          NVARCHAR(255) NOT NULL,
    occurred_on    DATE NOT NULL,
    department_id  INT NULL,
    severity       NVARCHAR(20) NOT NULL CONSTRAINT DF_risk_incidents_severity DEFAULT N'medium',
    impact         NVARCHAR(MAX) NULL,
    description    NVARCHAR(MAX) NULL,
    status         NVARCHAR(20) NOT NULL CONSTRAINT DF_risk_incidents_status DEFAULT N'open',
    capa_id        INT NULL,
    created_by     INT NULL,
    created_at     DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_incidents_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_incidents_pkey PRIMARY KEY (id),
    CONSTRAINT risk_incidents_severity_chk CHECK (severity IN (N'low', N'medium', N'high', N'critical')),
    CONSTRAINT risk_incidents_status_chk CHECK (status IN (N'open', N'under_review', N'closed'))
  );
END
GO

IF OBJECT_ID(N'dbo.risk_incident_risks', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_incident_risks (
    incident_id  INT NOT NULL,
    risk_id      INT NOT NULL,
    CONSTRAINT risk_incident_risks_pkey PRIMARY KEY (incident_id, risk_id),
    CONSTRAINT risk_incident_risks_incident_fk FOREIGN KEY (incident_id) REFERENCES dbo.risk_incidents (id),
    CONSTRAINT risk_incident_risks_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id)
  );
  CREATE INDEX idx_risk_incident_risks_risk ON dbo.risk_incident_risks (risk_id);
END
GO

IF OBJECT_ID(N'dbo.risk_files', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_files (
    id            INT IDENTITY(1,1) NOT NULL,
    risk_id       INT NOT NULL,
    entity_type   NVARCHAR(20) NOT NULL,
    entity_id     INT NOT NULL,
    file_url      NVARCHAR(MAX) NOT NULL,
    file_name     NVARCHAR(255) NOT NULL,
    file_mime     NVARCHAR(120) NULL,
    file_size     INT NULL,
    uploaded_by   INT NULL,
    uploaded_at   DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_files_uploaded DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_files_pkey PRIMARY KEY (id),
    CONSTRAINT risk_files_risk_fk FOREIGN KEY (risk_id) REFERENCES dbo.risks (id),
    CONSTRAINT risk_files_entity_chk CHECK (entity_type IN (N'assessment', N'treatment', N'observation', N'incident'))
  );
  CREATE INDEX idx_risk_files_entity ON dbo.risk_files (entity_type, entity_id);
END
GO

IF OBJECT_ID(N'dbo.risk_history', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.risk_history (
    id          INT IDENTITY(1,1) NOT NULL,
    risk_id     INT NOT NULL,
    action      NVARCHAR(60) NOT NULL,
    summary     NVARCHAR(1000) NOT NULL,
    details     NVARCHAR(MAX) NULL,
    user_id     INT NULL,
    user_name   NVARCHAR(255) NULL,
    created_at  DATETIMEOFFSET(3) NOT NULL CONSTRAINT DF_risk_history_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT risk_history_pkey PRIMARY KEY (id),
    CONSTRAINT risk_history_details_json CHECK (details IS NULL OR ISJSON(details) = 1)
  );
  CREATE INDEX idx_risk_history_risk ON dbo.risk_history (risk_id, created_at DESC);
END
GO

-- History is a record of what happened: rows can be added, never changed.
CREATE OR ALTER TRIGGER dbo.trg_risk_history_append_only ON dbo.risk_history
INSTEAD OF UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  THROW 51010, N'risk_history is append-only: rows cannot be changed or deleted.', 1;
END
GO
