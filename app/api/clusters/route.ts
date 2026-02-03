import { createAnonClient, createAdminClient } from '@/lib/supabase/server';
import { NextRequest, NextResponse } from 'next/server';
import { validateAdminAccess, logAdminAction, getClientIP } from '@/lib/auth/adminMiddleware';

// GET /api/clusters - Fetch cluster(s) information
export async function GET(request: NextRequest) {
    try {
        const supabase = await createAnonClient();
        const url = new URL(request.url);
        
        const clusterId = url.searchParams.get('id');
        const adminMode = url.searchParams.get('admin') === 'true';
        const includeTeams = url.searchParams.get('include_teams') === 'true';
        const includePitches = url.searchParams.get('include_pitches') === 'true';

        // Get current user
        const { data: { user }, error: userError } = await supabase.auth.getUser();

        if (userError || !user) {
            return NextResponse.json(
                { error: 'Not authenticated' },
                { status: 401 }
            );
        }

        const supabaseAdmin = createAdminClient();

        // Build base query
        let selectQuery = `
            *,
            monitor:profiles!clusters_monitor_id_fkey(id, full_name, email, photo_url),
            current_pitching_team:teams!clusters_current_pitching_team_id_fkey(id, name, domain, college:colleges(name)),
            winner_team:teams!clusters_winner_team_id_fkey(id, name)
        `;

        if (includeTeams) {
            selectQuery += `,
                teams!teams_cluster_id_fkey(
                    id, name, domain, tags, balance, total_invested, total_received,
                    is_finalized, is_qualified,
                    college:colleges(id, name, logo_url),
                    members:profiles(id, full_name, role)
                )
            `;
        }

        if (includePitches) {
            selectQuery += `,
                pitch_schedule!pitch_schedule_cluster_id_fkey(
                    id, team_id, pitch_title, pitch_abstract, scheduled_start,
                    actual_start, actual_end, status, pitch_position, is_completed,
                    team:teams(id, name, domain)
                )
            `;
        }

        // Single cluster query
        if (clusterId) {
            const { data: cluster, error: clusterError } = await supabaseAdmin
                .from('clusters')
                .select(selectQuery)
                .eq('id', clusterId)
                .single();

            if (clusterError) {
                console.error('Cluster fetch error:', clusterError);
                return NextResponse.json(
                    { error: 'Failed to fetch cluster' },
                    { status: 500 }
                );
            }

            return NextResponse.json({ cluster });
        }

        // Multiple clusters query
        let clustersQuery = supabaseAdmin
            .from('clusters')
            .select(selectQuery)
            .order('name');

        // For admin mode with cluster monitor, only show their cluster
        if (adminMode) {
            const authResult = await validateAdminAccess(['cluster_monitor', 'super_admin']);
            
            if (authResult.success && authResult.context?.isClusterMonitor) {
                clustersQuery = clustersQuery.eq('monitor_id', user.id);
            }
        }

        const { data: clusters, error: clustersError } = await clustersQuery;

        if (clustersError) {
            console.error('Clusters fetch error:', clustersError);
            return NextResponse.json(
                { error: 'Failed to fetch clusters' },
                { status: 500 }
            );
        }

        return NextResponse.json({ clusters: clusters || [] });
    } catch (error) {
        console.error('Clusters API error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}

// PATCH /api/clusters - Admin operations on clusters
export async function PATCH(request: NextRequest) {
    try {
        const authResult = await validateAdminAccess(['cluster_monitor', 'super_admin']);
        
        if (!authResult.success) {
            return authResult.error;
        }

        const context = authResult.context!;
        const body = await request.json();
        const { action, clusterId, data } = body;

        const supabaseAdmin = createAdminClient();
        const ip = getClientIP(request);

        // Validate cluster access for cluster monitors
        const targetClusterId = clusterId || context.clusterId;
        
        if (!targetClusterId) {
            return NextResponse.json(
                { error: 'Cluster ID required' },
                { status: 400 }
            );
        }

        if (!context.isSuperAdmin && context.clusterId !== targetClusterId) {
            return NextResponse.json(
                { error: 'Cannot modify another cluster' },
                { status: 403 }
            );
        }

        switch (action) {
            // Start a pitch (set team as currently pitching)
            case 'start_pitch': {
                const { teamId } = data || {};
                
                if (!teamId) {
                    return NextResponse.json(
                        { error: 'Team ID required' },
                        { status: 400 }
                    );
                }

                // Update cluster's current pitching team
                const { error: clusterError } = await supabaseAdmin
                    .from('clusters')
                    .update({
                        current_pitching_team_id: teamId,
                        current_stage: 'pitching',
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetClusterId);

                if (clusterError) throw clusterError;

                // Update pitch schedule
                const { error: pitchError } = await supabaseAdmin
                    .from('pitch_schedule')
                    .update({
                        status: 'in_progress',
                        actual_start: new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    })
                    .eq('team_id', teamId)
                    .eq('cluster_id', targetClusterId)
                    .eq('status', 'scheduled');

                if (pitchError) throw pitchError;

                await logAdminAction(
                    context.user.id,
                    'pitch_started',
                    teamId,
                    { cluster_id: targetClusterId },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Pitch started',
                    startTime: new Date().toISOString()
                });
            }

            // Stop/End current pitch
            case 'stop_pitch': {
                const { teamId, markComplete = true } = data || {};

                // Get current pitching team if not provided
                let pitchingTeamId = teamId;
                if (!pitchingTeamId) {
                    const { data: cluster } = await supabaseAdmin
                        .from('clusters')
                        .select('current_pitching_team_id')
                        .eq('id', targetClusterId)
                        .single();
                    
                    pitchingTeamId = cluster?.current_pitching_team_id;
                }

                if (!pitchingTeamId) {
                    return NextResponse.json(
                        { error: 'No active pitch to stop' },
                        { status: 400 }
                    );
                }

                // Clear current pitching team
                const { error: clusterError } = await supabaseAdmin
                    .from('clusters')
                    .update({
                        current_pitching_team_id: null,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetClusterId);

                if (clusterError) throw clusterError;

                // Update pitch schedule
                const updateData: Record<string, any> = {
                    status: markComplete ? 'completed' : 'cancelled',
                    actual_end: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                };

                if (markComplete) {
                    updateData.is_completed = true;
                    updateData.completed_at = new Date().toISOString();
                }

                const { error: pitchError } = await supabaseAdmin
                    .from('pitch_schedule')
                    .update(updateData)
                    .eq('team_id', pitchingTeamId)
                    .eq('cluster_id', targetClusterId)
                    .eq('status', 'in_progress');

                if (pitchError) throw pitchError;

                await logAdminAction(
                    context.user.id,
                    markComplete ? 'pitch_completed' : 'pitch_cancelled',
                    pitchingTeamId,
                    { cluster_id: targetClusterId },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: markComplete ? 'Pitch completed' : 'Pitch cancelled',
                    endTime: new Date().toISOString()
                });
            }

            // Skip a team's pitch
            case 'skip_pitch': {
                const { teamId } = data || {};
                
                if (!teamId) {
                    return NextResponse.json(
                        { error: 'Team ID required' },
                        { status: 400 }
                    );
                }

                const { error: pitchError } = await supabaseAdmin
                    .from('pitch_schedule')
                    .update({
                        status: 'cancelled',
                        updated_at: new Date().toISOString()
                    })
                    .eq('team_id', teamId)
                    .eq('cluster_id', targetClusterId)
                    .eq('status', 'scheduled');

                if (pitchError) throw pitchError;

                await logAdminAction(
                    context.user.id,
                    'pitch_skipped',
                    teamId,
                    { cluster_id: targetClusterId },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Pitch skipped'
                });
            }

            // Reorder pitch queue
            case 'reorder_queue': {
                const { newOrder } = data || {};
                
                if (!newOrder || !Array.isArray(newOrder)) {
                    return NextResponse.json(
                        { error: 'New order array required' },
                        { status: 400 }
                    );
                }

                // Update pitch positions
                for (let i = 0; i < newOrder.length; i++) {
                    await supabaseAdmin
                        .from('pitch_schedule')
                        .update({ 
                            pitch_position: i + 1,
                            updated_at: new Date().toISOString()
                        })
                        .eq('team_id', newOrder[i])
                        .eq('cluster_id', targetClusterId)
                        .eq('status', 'scheduled');
                }

                // Update cluster pitch order
                await supabaseAdmin
                    .from('clusters')
                    .update({
                        pitch_order: newOrder.map((_, i) => i + 1),
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetClusterId);

                await logAdminAction(
                    context.user.id,
                    'pitch_queue_reordered',
                    targetClusterId,
                    { new_order: newOrder },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Pitch queue reordered'
                });
            }

            // Open/Close bidding
            case 'toggle_bidding': {
                const { open } = data || {};
                
                const { error: updateError } = await supabaseAdmin
                    .from('clusters')
                    .update({
                        bidding_open: open ?? true,
                        bidding_deadline: open ? data?.deadline : null,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetClusterId);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    open ? 'bidding_opened' : 'bidding_closed',
                    targetClusterId,
                    { deadline: data?.deadline },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: open ? 'Bidding opened' : 'Bidding closed',
                    biddingOpen: open
                });
            }

            // Update cluster stage
            case 'set_stage': {
                const { stage } = data || {};
                
                const validStages = ['onboarding', 'entry_validation', 'pitching', 'bidding', 'locked', 'results_published'];
                if (!stage || !validStages.includes(stage)) {
                    return NextResponse.json(
                        { error: 'Invalid stage' },
                        { status: 400 }
                    );
                }

                const { error: updateError } = await supabaseAdmin
                    .from('clusters')
                    .update({
                        current_stage: stage,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetClusterId);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    'cluster_stage_changed',
                    targetClusterId,
                    { new_stage: stage },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: `Stage set to ${stage}`,
                    stage
                });
            }

            // Assign cluster monitor (super admin only)
            case 'assign_monitor': {
                if (!context.isSuperAdmin) {
                    return NextResponse.json(
                        { error: 'Only super admins can assign monitors' },
                        { status: 403 }
                    );
                }

                const { monitorId } = data || {};
                
                // Update the user's role to cluster_monitor
                if (monitorId) {
                    await supabaseAdmin
                        .from('profiles')
                        .update({ role: 'cluster_monitor' })
                        .eq('id', monitorId);
                }

                const { error: updateError } = await supabaseAdmin
                    .from('clusters')
                    .update({
                        monitor_id: monitorId || null,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetClusterId);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    'cluster_monitor_assigned',
                    targetClusterId,
                    { monitor_id: monitorId },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: monitorId ? 'Monitor assigned' : 'Monitor removed'
                });
            }

            // Update cluster settings
            case 'update_settings': {
                const allowedFields = ['name', 'location', 'max_teams', 'pitch_duration_seconds'];
                const updateData: Record<string, any> = { updated_at: new Date().toISOString() };
                
                for (const field of allowedFields) {
                    if (data?.[field] !== undefined) {
                        updateData[field] = data[field];
                    }
                }

                const { error: updateError } = await supabaseAdmin
                    .from('clusters')
                    .update(updateData)
                    .eq('id', targetClusterId);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    'cluster_settings_updated',
                    targetClusterId,
                    { fields_updated: Object.keys(updateData) },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Cluster settings updated'
                });
            }

            default:
                return NextResponse.json(
                    { error: `Unknown action: ${action}` },
                    { status: 400 }
                );
        }
    } catch (error) {
        console.error('Clusters PATCH error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}

// POST /api/clusters - Create a new cluster (super admin only)
export async function POST(request: NextRequest) {
    try {
        const authResult = await validateAdminAccess(['super_admin']);
        
        if (!authResult.success) {
            return authResult.error;
        }

        const context = authResult.context!;
        const body = await request.json();
        const { name, location, maxTeams = 10, pitchDurationSeconds = 180 } = body;

        if (!name) {
            return NextResponse.json(
                { error: 'Cluster name required' },
                { status: 400 }
            );
        }

        const supabaseAdmin = createAdminClient();
        const ip = getClientIP(request);

        const { data: cluster, error: createError } = await supabaseAdmin
            .from('clusters')
            .insert({
                name,
                location,
                max_teams: maxTeams,
                pitch_duration_seconds: pitchDurationSeconds,
                current_stage: 'onboarding',
                bidding_open: false,
                is_complete: false
            })
            .select()
            .single();

        if (createError) {
            throw createError;
        }

        await logAdminAction(
            context.user.id,
            'cluster_created',
            cluster.id,
            { name, location },
            ip
        );

        return NextResponse.json({
            success: true,
            cluster,
            message: 'Cluster created successfully'
        });
    } catch (error) {
        console.error('Clusters POST error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
