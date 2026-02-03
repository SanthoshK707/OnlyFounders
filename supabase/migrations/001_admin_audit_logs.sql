-- ============================================
-- Admin Action Logs Migration
-- Enhanced audit logging for admin operations
-- ============================================

-- This table extends the existing audit_logs with admin-specific tracking
-- Ensure immutable logging for dispute resolution

-- Add index for faster admin action queries
CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_actions 
ON audit_logs(event_type, created_at DESC) 
WHERE event_type LIKE 'admin_%' OR event_type LIKE '%_override%';

-- Create view for admin action summary
CREATE OR REPLACE VIEW admin_action_summary AS
SELECT 
    al.id,
    al.event_type,
    al.actor_id,
    p.full_name as actor_name,
    p.role as actor_role,
    al.target_id,
    al.metadata,
    al.ip_address,
    al.created_at
FROM audit_logs al
LEFT JOIN profiles p ON p.id = al.actor_id
WHERE al.event_type IN (
    'event_frozen',
    'event_unfrozen',
    'event_stage_changed',
    'event_timeline_updated',
    'team_state_override',
    'announcement_created',
    'pitch_started',
    'pitch_completed',
    'pitch_cancelled',
    'pitch_skipped',
    'pitch_queue_reordered',
    'bidding_opened',
    'bidding_closed',
    'cluster_stage_changed',
    'cluster_monitor_assigned',
    'cluster_settings_updated',
    'cluster_created',
    'teams_shuffled',
    'team_cluster_reassigned',
    'teams_bulk_assigned',
    'team_updated'
)
ORDER BY al.created_at DESC;

-- Grant permissions
GRANT SELECT ON admin_action_summary TO authenticated;

-- Function to get admin action count by type (useful for dashboards)
CREATE OR REPLACE FUNCTION get_admin_action_stats(
    start_date TIMESTAMP WITH TIME ZONE DEFAULT NOW() - INTERVAL '24 hours',
    end_date TIMESTAMP WITH TIME ZONE DEFAULT NOW()
)
RETURNS TABLE (
    event_type VARCHAR(100),
    action_count BIGINT,
    unique_actors BIGINT
) AS $$
BEGIN
    RETURN QUERY
    SELECT 
        al.event_type,
        COUNT(*)::BIGINT as action_count,
        COUNT(DISTINCT al.actor_id)::BIGINT as unique_actors
    FROM audit_logs al
    WHERE al.created_at BETWEEN start_date AND end_date
    AND al.event_type IN (
        'event_frozen', 'event_unfrozen', 'pitch_started', 'pitch_completed',
        'bidding_opened', 'bidding_closed', 'team_state_override', 'announcement_created'
    )
    GROUP BY al.event_type
    ORDER BY action_count DESC;
END;
$$ LANGUAGE plpgsql;

-- Immutable logging policy - prevent deletions
CREATE POLICY "Audit logs are immutable" ON audit_logs 
    FOR DELETE USING (false);

-- Prevent updates to audit logs
CREATE POLICY "Audit logs cannot be updated" ON audit_logs 
    FOR UPDATE USING (false);

COMMENT ON TABLE audit_logs IS 'Immutable audit trail for all system actions. Records cannot be modified or deleted.';
