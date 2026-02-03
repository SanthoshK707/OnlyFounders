import { createAnonClient, createAdminClient } from '@/lib/supabase/server';
import { NextRequest, NextResponse } from 'next/server';
import { validateAdminAccess, logAdminAction, getClientIP } from '@/lib/auth/adminMiddleware';

// GET /api/teams - Fetch user's team information OR admin cluster teams
export async function GET(request: NextRequest) {
    try {
        const supabase = await createAnonClient();
        const url = new URL(request.url);
        
        // Admin mode: fetch teams by cluster
        const clusterId = url.searchParams.get('cluster_id');
        const adminMode = url.searchParams.get('admin') === 'true';

        // Get current user
        const { data: { user }, error: userError } = await supabase.auth.getUser();

        if (userError || !user) {
            return NextResponse.json(
                { error: 'Not authenticated' },
                { status: 401 }
            );
        }

        // Admin mode - fetch teams for a cluster
        if (adminMode || clusterId) {
            const authResult = await validateAdminAccess(['cluster_monitor', 'super_admin']);
            
            if (!authResult.success) {
                return authResult.error;
            }

            const supabaseAdmin = createAdminClient();
            const context = authResult.context!;
            
            // Use provided cluster ID or the monitor's assigned cluster
            const targetClusterId = clusterId || context.clusterId;
            
            if (!targetClusterId && context.isClusterMonitor) {
                return NextResponse.json(
                    { error: 'No cluster assigned to this monitor' },
                    { status: 400 }
                );
            }

            // Build query for teams
            let teamsQuery = supabaseAdmin
                .from('teams')
                .select(`
                    *,
                    cluster:clusters(id, name, location, pitch_duration_seconds, bidding_open, current_stage),
                    college:colleges(id, name, logo_url),
                    members:profiles(id, full_name, email, role, photo_url)
                `);

            // Filter by cluster if specified
            if (targetClusterId) {
                teamsQuery = teamsQuery.eq('cluster_id', targetClusterId);
            }
            
            // Super admin can see all teams
            if (!context.isSuperAdmin && !targetClusterId) {
                return NextResponse.json(
                    { error: 'Cluster ID required for cluster monitors' },
                    { status: 400 }
                );
            }

            const { data: teams, error: teamsError } = await teamsQuery;

            if (teamsError) {
                console.error('Teams fetch error:', teamsError);
                return NextResponse.json(
                    { error: 'Failed to fetch teams' },
                    { status: 500 }
                );
            }

            return NextResponse.json({
                teams: teams || [],
                clusterId: targetClusterId,
                isAdmin: true,
            });
        }

        // Regular user mode - get user's own team
        const { data: profile, error: profileError } = await supabase
            .from('profiles')
            .select(`
                *,
                team:teams(
                    *,
                    cluster:clusters(
                        id,
                        name,
                        pitch_order
                    ),
                    college:colleges(
                        id,
                        name
                    )
                )
            `)
            .eq('id', user.id)
            .single();

        if (profileError) {
            console.error('Profile fetch error:', profileError);
            return NextResponse.json(
                { error: 'Failed to fetch team information' },
                { status: 500 }
            );
        }

        if (!profile.team) {
            return NextResponse.json({ team: null });
        }

        // Get all team members
        const { data: members, error: membersError } = await supabase
            .from('profiles')
            .select('id, full_name, email, role')
            .eq('team_id', profile.team.id);

        if (membersError) {
            console.error('Members fetch error:', membersError);
        }

        return NextResponse.json({
            team: {
                ...profile.team,
                members: members || []
            },
            isLeader: profile.role === 'team_lead'
        });
    } catch (error) {
        console.error('Teams API error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}

// PATCH /api/teams - Admin operations on teams (shuffle, reassign cluster, etc.)
export async function PATCH(request: NextRequest) {
    try {
        const authResult = await validateAdminAccess(['cluster_monitor', 'super_admin']);
        
        if (!authResult.success) {
            return authResult.error;
        }

        const context = authResult.context!;
        const body = await request.json();
        const { action, teamId, clusterId, teamIds, data } = body;

        const supabaseAdmin = createAdminClient();
        const ip = getClientIP(request);

        switch (action) {
            // Shuffle teams within a cluster (reorder pitch order)
            case 'shuffle': {
                if (!context.isSuperAdmin && context.clusterId !== clusterId) {
                    return NextResponse.json(
                        { error: 'Cannot shuffle teams in another cluster' },
                        { status: 403 }
                    );
                }

                const targetCluster = clusterId || context.clusterId;
                if (!targetCluster) {
                    return NextResponse.json(
                        { error: 'Cluster ID required' },
                        { status: 400 }
                    );
                }

                // Get current teams in cluster
                const { data: teams } = await supabaseAdmin
                    .from('teams')
                    .select('id')
                    .eq('cluster_id', targetCluster);

                if (!teams || teams.length === 0) {
                    return NextResponse.json(
                        { error: 'No teams in cluster' },
                        { status: 400 }
                    );
                }

                // Generate random order
                const shuffledOrder = teams
                    .map(t => t.id)
                    .sort(() => Math.random() - 0.5);

                // Update cluster pitch order
                const { error: updateError } = await supabaseAdmin
                    .from('clusters')
                    .update({ 
                        pitch_order: shuffledOrder.map((_, i) => i + 1),
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetCluster);

                if (updateError) {
                    throw updateError;
                }

                // Update pitch schedule positions
                for (let i = 0; i < shuffledOrder.length; i++) {
                    await supabaseAdmin
                        .from('pitch_schedule')
                        .update({ pitch_position: i + 1 })
                        .eq('team_id', shuffledOrder[i])
                        .eq('cluster_id', targetCluster);
                }

                await logAdminAction(
                    context.user.id,
                    'teams_shuffled',
                    targetCluster,
                    { team_order: shuffledOrder },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    newOrder: shuffledOrder,
                    message: 'Teams shuffled successfully'
                });
            }

            // Reassign a team to a different cluster
            case 'reassign_cluster': {
                if (!context.isSuperAdmin) {
                    return NextResponse.json(
                        { error: 'Only super admins can reassign clusters' },
                        { status: 403 }
                    );
                }

                if (!teamId || !clusterId) {
                    return NextResponse.json(
                        { error: 'Team ID and Cluster ID required' },
                        { status: 400 }
                    );
                }

                // Get old cluster for logging
                const { data: team } = await supabaseAdmin
                    .from('teams')
                    .select('cluster_id')
                    .eq('id', teamId)
                    .single();

                const { error: updateError } = await supabaseAdmin
                    .from('teams')
                    .update({ 
                        cluster_id: clusterId,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', teamId);

                if (updateError) {
                    throw updateError;
                }

                await logAdminAction(
                    context.user.id,
                    'team_cluster_reassigned',
                    teamId,
                    { 
                        old_cluster_id: team?.cluster_id,
                        new_cluster_id: clusterId 
                    },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Team reassigned successfully'
                });
            }

            // Bulk reassign teams (for initial cluster assignment)
            case 'bulk_assign': {
                if (!context.isSuperAdmin) {
                    return NextResponse.json(
                        { error: 'Only super admins can bulk assign' },
                        { status: 403 }
                    );
                }

                if (!teamIds || !Array.isArray(teamIds) || !clusterId) {
                    return NextResponse.json(
                        { error: 'Team IDs array and Cluster ID required' },
                        { status: 400 }
                    );
                }

                const { error: updateError } = await supabaseAdmin
                    .from('teams')
                    .update({ 
                        cluster_id: clusterId,
                        updated_at: new Date().toISOString()
                    })
                    .in('id', teamIds);

                if (updateError) {
                    throw updateError;
                }

                await logAdminAction(
                    context.user.id,
                    'teams_bulk_assigned',
                    clusterId,
                    { team_ids: teamIds, count: teamIds.length },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    count: teamIds.length,
                    message: `${teamIds.length} teams assigned to cluster`
                });
            }

            // Update team data (domain, tags, etc.)
            case 'update_team': {
                if (!teamId) {
                    return NextResponse.json(
                        { error: 'Team ID required' },
                        { status: 400 }
                    );
                }

                // Cluster monitors can only update teams in their cluster
                if (!context.isSuperAdmin) {
                    const { data: team } = await supabaseAdmin
                        .from('teams')
                        .select('cluster_id')
                        .eq('id', teamId)
                        .single();

                    if (team?.cluster_id !== context.clusterId) {
                        return NextResponse.json(
                            { error: 'Cannot update teams outside your cluster' },
                            { status: 403 }
                        );
                    }
                }

                const allowedFields = ['name', 'domain', 'tags', 'social_links'];
                const updateData: Record<string, any> = { updated_at: new Date().toISOString() };
                
                for (const field of allowedFields) {
                    if (data?.[field] !== undefined) {
                        updateData[field] = data[field];
                    }
                }

                const { error: updateError } = await supabaseAdmin
                    .from('teams')
                    .update(updateData)
                    .eq('id', teamId);

                if (updateError) {
                    throw updateError;
                }

                await logAdminAction(
                    context.user.id,
                    'team_updated',
                    teamId,
                    { fields_updated: Object.keys(updateData) },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Team updated successfully'
                });
            }

            default:
                return NextResponse.json(
                    { error: `Unknown action: ${action}` },
                    { status: 400 }
                );
        }
    } catch (error) {
        console.error('Teams PATCH error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
