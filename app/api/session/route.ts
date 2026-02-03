import { createAnonClient, createAdminClient } from '@/lib/supabase/server';
import { NextRequest, NextResponse } from 'next/server';
import { validateAdminAccess, logAdminAction, getClientIP } from '@/lib/auth/adminMiddleware';

// GET /api/session - Get current event state
export async function GET(request: NextRequest) {
    try {
        const supabase = await createAnonClient();

        // Get current user
        const { data: { user }, error: userError } = await supabase.auth.getUser();

        if (userError || !user) {
            return NextResponse.json(
                { error: 'Not authenticated' },
                { status: 401 }
            );
        }

        const supabaseAdmin = createAdminClient();

        // Get event state
        const { data: eventState, error: stateError } = await supabaseAdmin
            .from('event_state')
            .select(`
                *,
                frozen_by_profile:profiles!event_state_frozen_by_fkey(id, full_name, email)
            `)
            .single();

        if (stateError && stateError.code !== 'PGRST116') {
            console.error('Event state fetch error:', stateError);
            return NextResponse.json(
                { error: 'Failed to fetch event state' },
                { status: 500 }
            );
        }

        // Get active announcements
        const { data: announcements } = await supabaseAdmin
            .from('announcements')
            .select('*')
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(10);

        return NextResponse.json({
            eventState: eventState || {
                current_stage: 'onboarding',
                is_frozen: false
            },
            announcements: announcements || []
        });
    } catch (error) {
        console.error('Session API error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}

// PATCH /api/session - Admin operations on event state
export async function PATCH(request: NextRequest) {
    try {
        const authResult = await validateAdminAccess(['super_admin']);
        
        if (!authResult.success) {
            return authResult.error;
        }

        const context = authResult.context!;
        const body = await request.json();
        const { action, data } = body;

        const supabaseAdmin = createAdminClient();
        const ip = getClientIP(request);

        switch (action) {
            // Emergency freeze (Kill Switch)
            case 'freeze': {
                const { reason } = data || {};

                const { error: updateError } = await supabaseAdmin
                    .from('event_state')
                    .update({
                        is_frozen: true,
                        frozen_at: new Date().toISOString(),
                        frozen_by: context.user.id,
                        settings: {
                            freeze_reason: reason || 'Emergency freeze activated'
                        },
                        updated_at: new Date().toISOString()
                    })
                    .not('id', 'is', null); // Update all rows (should be only 1)

                if (updateError) throw updateError;

                // Also freeze all clusters
                await supabaseAdmin
                    .from('clusters')
                    .update({
                        current_stage: 'locked',
                        bidding_open: false,
                        updated_at: new Date().toISOString()
                    })
                    .not('id', 'is', null);

                // Create urgent announcement
                await supabaseAdmin.from('announcements').insert({
                    title: '🚨 Event Frozen',
                    message: reason || 'The event has been temporarily frozen by administration. Please wait for further instructions.',
                    priority: 'urgent',
                    target_audience: 'all',
                    created_by: context.user.id,
                    is_active: true
                });

                await logAdminAction(
                    context.user.id,
                    'event_frozen',
                    undefined,
                    { reason },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Event frozen - Kill switch activated',
                    frozenAt: new Date().toISOString()
                });
            }

            // Unfreeze event
            case 'unfreeze': {
                const { error: updateError } = await supabaseAdmin
                    .from('event_state')
                    .update({
                        is_frozen: false,
                        frozen_at: null,
                        frozen_by: null,
                        updated_at: new Date().toISOString()
                    })
                    .not('id', 'is', null);

                if (updateError) throw updateError;

                // Deactivate freeze announcement
                await supabaseAdmin
                    .from('announcements')
                    .update({ is_active: false })
                    .eq('title', '🚨 Event Frozen');

                // Create resume announcement
                await supabaseAdmin.from('announcements').insert({
                    title: '✅ Event Resumed',
                    message: 'The event has resumed. You may continue with your activities.',
                    priority: 'high',
                    target_audience: 'all',
                    created_by: context.user.id,
                    is_active: true,
                    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString() // 30 min expiry
                });

                await logAdminAction(
                    context.user.id,
                    'event_unfrozen',
                    undefined,
                    {},
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Event unfrozen'
                });
            }

            // Update event stage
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
                    .from('event_state')
                    .update({
                        current_stage: stage,
                        updated_at: new Date().toISOString()
                    })
                    .not('id', 'is', null);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    'event_stage_changed',
                    undefined,
                    { new_stage: stage },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: `Event stage set to ${stage}`,
                    stage
                });
            }

            // Update event timeline
            case 'update_timeline': {
                const allowedFields = [
                    'registration_deadline',
                    'entry_start_time',
                    'entry_end_time',
                    'pitching_start_time',
                    'pitching_end_time',
                    'bidding_deadline',
                    'results_announcement_time'
                ];

                const updateData: Record<string, any> = { updated_at: new Date().toISOString() };
                
                for (const field of allowedFields) {
                    if (data?.[field] !== undefined) {
                        updateData[field] = data[field];
                    }
                }

                const { error: updateError } = await supabaseAdmin
                    .from('event_state')
                    .update(updateData)
                    .not('id', 'is', null);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    'event_timeline_updated',
                    undefined,
                    { fields_updated: Object.keys(updateData) },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: 'Event timeline updated'
                });
            }

            // Create announcement
            case 'announce': {
                const { title, message, priority = 'normal', target = 'all', expiresIn } = data || {};

                if (!title || !message) {
                    return NextResponse.json(
                        { error: 'Title and message required' },
                        { status: 400 }
                    );
                }

                const announcementData: any = {
                    title,
                    message,
                    priority,
                    target_audience: target,
                    created_by: context.user.id,
                    is_active: true
                };

                if (expiresIn) {
                    announcementData.expires_at = new Date(Date.now() + expiresIn * 1000).toISOString();
                }

                const { data: announcement, error: createError } = await supabaseAdmin
                    .from('announcements')
                    .insert(announcementData)
                    .select()
                    .single();

                if (createError) throw createError;

                await logAdminAction(
                    context.user.id,
                    'announcement_created',
                    announcement.id,
                    { title, priority, target },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    announcement,
                    message: 'Announcement created'
                });
            }

            // Override team state (super admin override)
            case 'override_team': {
                const { teamId, field, value, reason } = data || {};

                if (!teamId || !field || value === undefined) {
                    return NextResponse.json(
                        { error: 'Team ID, field, and value required' },
                        { status: 400 }
                    );
                }

                const allowedOverrides = ['balance', 'total_invested', 'total_received', 'is_finalized', 'is_qualified'];
                if (!allowedOverrides.includes(field)) {
                    return NextResponse.json(
                        { error: `Cannot override field: ${field}` },
                        { status: 400 }
                    );
                }

                // Get old value for logging
                const { data: oldTeam } = await supabaseAdmin
                    .from('teams')
                    .select(field)
                    .eq('id', teamId)
                    .single();

                const { error: updateError } = await supabaseAdmin
                    .from('teams')
                    .update({
                        [field]: value,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', teamId);

                if (updateError) throw updateError;

                await logAdminAction(
                    context.user.id,
                    'team_state_override',
                    teamId,
                    { 
                        field,
                        old_value: oldTeam?.[field],
                        new_value: value,
                        reason 
                    },
                    ip
                );

                return NextResponse.json({
                    success: true,
                    message: `Team ${field} overridden to ${value}`
                });
            }

            default:
                return NextResponse.json(
                    { error: `Unknown action: ${action}` },
                    { status: 400 }
                );
        }
    } catch (error) {
        console.error('Session PATCH error:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
