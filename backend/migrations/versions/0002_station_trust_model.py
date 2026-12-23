"""Station audit, evidence and trust gates.

Revision ID: 0002_station_trust_model
Revises: 0001_initial_schema
Create Date: 2026-12-23
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0002_station_trust_model"
down_revision: Union[str, Sequence[str], None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("charging_stations", sa.Column(
        "audit_verdict", sa.String(32), nullable=False, server_default="pending"
    ))
    op.add_column("charging_stations", sa.Column("audit_tier", sa.SmallInteger(), nullable=True))
    op.add_column("charging_stations", sa.Column("audit_checked_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("charging_stations", sa.Column("audit_report_version", sa.String(64), nullable=True))
    op.add_column("charging_stations", sa.Column("audit_summary", sa.Text(), nullable=True))
    op.add_column("charging_stations", sa.Column(
        "access_level", sa.String(24), nullable=False, server_default="unknown"
    ))
    op.add_column("charging_stations", sa.Column(
        "planner_eligible", sa.Boolean(), nullable=False, server_default=sa.false()
    ))
    op.add_column("charging_stations", sa.Column(
        "navigation_eligible", sa.Boolean(), nullable=False, server_default=sa.false()
    ))
    op.add_column("charging_stations", sa.Column(
        "canonical_station_id", postgresql.UUID(as_uuid=True), nullable=True
    ))
    op.add_column("charging_stations", sa.Column(
        "duplicate_group_id", postgresql.UUID(as_uuid=True), nullable=True
    ))
    op.add_column("charging_stations", sa.Column("retired_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("charging_stations", sa.Column("retirement_reason", sa.Text(), nullable=True))
    op.add_column("charging_stations", sa.Column("google_place_id", sa.Text(), nullable=True))
    op.create_foreign_key(
        "fk_charging_stations_canonical_station",
        "charging_stations", "charging_stations",
        ["canonical_station_id"], ["id"], ondelete="SET NULL",
    )
    op.create_check_constraint(
        "ck_charging_stations_audit_verdict", "charging_stations",
        "audit_verdict IN ('confirmed_operational','confirmed_location_only','plausible_listed','contradicted_field','not_found','pending')",
    )
    op.create_check_constraint(
        "ck_charging_stations_access_level", "charging_stations",
        "access_level IN ('public','private','restricted','unknown')",
    )
    op.create_check_constraint(
        "ck_charging_stations_audit_tier", "charging_stations",
        "audit_tier IS NULL OR audit_tier BETWEEN 1 AND 4",
    )

    op.add_column("charging_connectors", sa.Column(
        "power_semantics", sa.String(24), nullable=False, server_default="unknown"
    ))
    op.add_column("charging_connectors", sa.Column("power_evidence_url", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_charging_connectors_power_semantics", "charging_connectors",
        "power_semantics IN ('per_connector','aggregate','unknown')",
    )
    op.create_check_constraint(
        "ck_charging_connectors_power_nonnegative", "charging_connectors",
        "power_kw IS NULL OR power_kw >= 0",
    )

    op.create_table(
        "station_audit_batches",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("report_name", sa.Text(), nullable=False),
        sa.Column("report_version", sa.String(64), nullable=False),
        sa.Column("report_date", sa.Date(), nullable=True),
        sa.Column("baseline_as_of", sa.Date(), nullable=True),
        sa.Column("baseline_active_count", sa.Integer(), nullable=True),
        sa.Column("verdict_counts", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("source_file_sha256", sa.String(64), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="prepared"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("baseline_active_count IS NULL OR baseline_active_count >= 0", name="ck_station_audit_batches_count"),
        sa.CheckConstraint("status IN ('prepared','importing','matching','partially_applied','completed','failed')", name="ck_station_audit_batches_status"),
    )

    op.create_table(
        "station_duplicate_groups",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("audit_batch_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("station_audit_batches.id", ondelete="SET NULL"), nullable=True),
        sa.Column("canonical_station_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("charging_stations.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="needs_review"),
        sa.Column("resolution_reason", sa.Text(), nullable=True),
        sa.Column("evidence_urls", postgresql.ARRAY(sa.Text()), nullable=False, server_default=sa.text("ARRAY[]::text[]")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("status IN ('needs_review','merged','rejected','split_required')", name="ck_station_duplicate_groups_status"),
    )
    op.create_foreign_key(
        "fk_charging_stations_duplicate_group",
        "charging_stations", "station_duplicate_groups",
        ["duplicate_group_id"], ["id"], ondelete="SET NULL",
    )

    op.create_table(
        "station_audit_import_rows",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("audit_batch_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("station_audit_batches.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("report_ref", sa.String(24), nullable=False),
        sa.Column("verdict", sa.String(32), nullable=False),
        sa.Column("priority_tier", sa.SmallInteger(), nullable=True),
        sa.Column("station_name", sa.Text(), nullable=False),
        sa.Column("operator_name", sa.Text(), nullable=True),
        sa.Column("city", sa.Text(), nullable=True),
        sa.Column("state", sa.Text(), nullable=True),
        sa.Column("baseline_latitude", sa.Float(), nullable=True),
        sa.Column("baseline_longitude", sa.Float(), nullable=True),
        sa.Column("baseline_power_kw", sa.Numeric(7, 2), nullable=True),
        sa.Column("problem_summary", sa.Text(), nullable=True),
        sa.Column("corrected_values", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("unresolved_notes", sa.Text(), nullable=True),
        sa.Column("evidence_urls", postgresql.ARRAY(sa.Text()), nullable=False, server_default=sa.text("ARRAY[]::text[]")),
        sa.Column("matched_station_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("charging_stations.id", ondelete="SET NULL"), nullable=True),
        sa.Column("match_status", sa.String(24), nullable=False, server_default="unmatched"),
        sa.Column("match_method", sa.String(32), nullable=True),
        sa.Column("match_score", sa.Numeric(4, 3), nullable=True),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("audit_batch_id", "report_ref", name="uq_station_audit_report_ref"),
        sa.CheckConstraint("verdict IN ('confirmed_operational','confirmed_location_only','plausible_listed','contradicted_field','not_found','pending')", name="ck_station_audit_import_verdict"),
        sa.CheckConstraint("priority_tier IS NULL OR priority_tier BETWEEN 1 AND 4", name="ck_station_audit_import_tier"),
        sa.CheckConstraint("baseline_latitude IS NULL OR baseline_latitude BETWEEN -90 AND 90", name="ck_station_audit_import_lat"),
        sa.CheckConstraint("baseline_longitude IS NULL OR baseline_longitude BETWEEN -180 AND 180", name="ck_station_audit_import_lon"),
        sa.CheckConstraint("baseline_power_kw IS NULL OR baseline_power_kw >= 0", name="ck_station_audit_import_power"),
        sa.CheckConstraint("match_status IN ('unmatched','matched_exact','matched_review','ambiguous','not_in_baseline','applied')", name="ck_station_audit_import_match_status"),
        sa.CheckConstraint("match_score IS NULL OR match_score BETWEEN 0 AND 1", name="ck_station_audit_import_match_score"),
    )

    op.create_table(
        "station_evidence",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("station_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("charging_stations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("audit_batch_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("station_audit_batches.id", ondelete="SET NULL"), nullable=True),
        sa.Column("source_type", sa.String(32), nullable=False),
        sa.Column("evidence_type", sa.String(24), nullable=False),
        sa.Column("evidence_url", sa.Text(), nullable=False),
        sa.Column("source_label", sa.Text(), nullable=True),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confidence_score", sa.Numeric(4, 3), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("source_type IN ('operator_official','government_registry','independent_location','recent_checkin','aggregator','openstreetmap','other')", name="ck_station_evidence_source_type"),
        sa.CheckConstraint("evidence_type IN ('operational','location','specification','access','contradiction','not_found')", name="ck_station_evidence_type"),
        sa.CheckConstraint("confidence_score IS NULL OR confidence_score BETWEEN 0 AND 1", name="ck_station_evidence_confidence"),
    )

    op.create_table(
        "station_field_evidence",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("station_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("charging_stations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("audit_batch_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("station_audit_batches.id", ondelete="SET NULL"), nullable=True),
        sa.Column("audit_import_row_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("station_audit_import_rows.id", ondelete="SET NULL"), nullable=True),
        sa.Column("evidence_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("station_evidence.id", ondelete="SET NULL"), nullable=True),
        sa.Column("field_name", sa.String(64), nullable=False),
        sa.Column("previous_value", postgresql.JSONB(), nullable=True),
        sa.Column("corrected_value", postgresql.JSONB(), nullable=True),
        sa.Column("correction_applied", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_index("ix_stations_audit_verdict_active", "charging_stations", ["audit_verdict", "is_active"])
    op.create_index("ix_stations_planner_eligible", "charging_stations", ["planner_eligible", "audit_verdict", "is_active"])
    op.create_index("ix_stations_duplicate_group", "charging_stations", ["duplicate_group_id"])
    op.create_index("ix_audit_import_batch_verdict", "station_audit_import_rows", ["audit_batch_id", "verdict"])
    op.create_index("ix_audit_import_match", "station_audit_import_rows", ["match_status", "matched_station_id"])
    op.create_index("ix_audit_import_coordinates", "station_audit_import_rows", ["baseline_latitude", "baseline_longitude"])
    op.create_index("ix_station_evidence_station", "station_evidence", ["station_id", "evidence_type"])
    op.create_index("ix_station_field_evidence_station", "station_field_evidence", ["station_id", "field_name"])
    op.create_index("ix_station_duplicate_canonical", "station_duplicate_groups", ["canonical_station_id", "status"])


def downgrade() -> None:
    op.drop_index("ix_station_duplicate_canonical", table_name="station_duplicate_groups")
    op.drop_index("ix_station_field_evidence_station", table_name="station_field_evidence")
    op.drop_index("ix_station_evidence_station", table_name="station_evidence")
    op.drop_index("ix_audit_import_coordinates", table_name="station_audit_import_rows")
    op.drop_index("ix_audit_import_match", table_name="station_audit_import_rows")
    op.drop_index("ix_audit_import_batch_verdict", table_name="station_audit_import_rows")
    op.drop_index("ix_stations_duplicate_group", table_name="charging_stations")
    op.drop_index("ix_stations_planner_eligible", table_name="charging_stations")
    op.drop_index("ix_stations_audit_verdict_active", table_name="charging_stations")

    op.drop_table("station_field_evidence")
    op.drop_table("station_evidence")
    op.drop_table("station_audit_import_rows")
    op.drop_constraint("fk_charging_stations_duplicate_group", "charging_stations", type_="foreignkey")
    op.drop_table("station_duplicate_groups")
    op.drop_table("station_audit_batches")

    op.drop_constraint("ck_charging_connectors_power_nonnegative", "charging_connectors", type_="check")
    op.drop_constraint("ck_charging_connectors_power_semantics", "charging_connectors", type_="check")
    op.drop_column("charging_connectors", "power_evidence_url")
    op.drop_column("charging_connectors", "power_semantics")

    op.drop_constraint("ck_charging_stations_audit_tier", "charging_stations", type_="check")
    op.drop_constraint("ck_charging_stations_access_level", "charging_stations", type_="check")
    op.drop_constraint("ck_charging_stations_audit_verdict", "charging_stations", type_="check")
    op.drop_constraint("fk_charging_stations_canonical_station", "charging_stations", type_="foreignkey")
    for column in (
        "google_place_id", "retirement_reason", "retired_at", "duplicate_group_id",
        "canonical_station_id", "navigation_eligible", "planner_eligible",
        "access_level", "audit_summary", "audit_report_version", "audit_checked_at",
        "audit_tier", "audit_verdict",
    ):
        op.drop_column("charging_stations", column)
