// ============================================
// Admin Authentication Middleware
// ============================================
// Provides role-based access control for admin routes

import { createAnonClient, createAdminClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import type { UserRole, Profile } from '@/lib/types/OnlyFoundersEvent';

export type AdminRole = 'cluster_monitor' | 'super_admin';
export type AllowedRoles = AdminRole | AdminRole[];

export interface AdminContext {
    user: {
        id: string;
        email: string;
    };
    profile: Profile;
    isClusterMonitor: boolean;
    isSuperAdmin: boolean;
    clusterId?: string; // If user is a cluster monitor
}

export interface AuthResult {
    success: boolean;
    context?: AdminContext;
    error?: NextResponse;
}

/**
 * Validates that the current user has admin privileges
 * @param allowedRoles - Roles that can access this route
 * @returns AuthResult with context if successful, error response if not
 */
export async function validateAdminAccess(
    allowedRoles: AllowedRoles = ['cluster_monitor', 'super_admin']
): Promise<AuthResult> {
    try {
        const supabase = await createAnonClient();
        const supabaseAdmin = createAdminClient();

        // Get current user from session
        const { data: { user }, error: userError } = await supabase.auth.getUser();

        if (userError || !user) {
            return {
                success: false,
                error: NextResponse.json(
                    { error: 'Not authenticated' },
                    { status: 401 }
                ),
            };
        }

        // Fetch user profile with cluster info
        const { data: profile, error: profileError } = await supabaseAdmin
            .from('profiles')
            .select(`
                *,
                college:colleges(*),
                team:teams(*)
            `)
            .eq('id', user.id)
            .single();

        if (profileError || !profile) {
            return {
                success: false,
                error: NextResponse.json(
                    { error: 'Profile not found' },
                    { status: 404 }
                ),
            };
        }

        // Check if user has required role
        const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
        const userRole = profile.role as UserRole;

        if (!roles.includes(userRole as AdminRole)) {
            return {
                success: false,
                error: NextResponse.json(
                    { error: 'Insufficient permissions' },
                    { status: 403 }
                ),
            };
        }

        // If cluster monitor, fetch their assigned cluster
        let clusterId: string | undefined;
        if (userRole === 'cluster_monitor') {
            const { data: cluster } = await supabaseAdmin
                .from('clusters')
                .select('id')
                .eq('monitor_id', user.id)
                .single();
            
            clusterId = cluster?.id;
        }

        return {
            success: true,
            context: {
                user: {
                    id: user.id,
                    email: user.email || '',
                },
                profile: profile as Profile,
                isClusterMonitor: userRole === 'cluster_monitor',
                isSuperAdmin: userRole === 'super_admin',
                clusterId,
            },
        };
    } catch (error) {
        console.error('Admin auth middleware error:', error);
        return {
            success: false,
            error: NextResponse.json(
                { error: 'Authentication failed' },
                { status: 500 }
            ),
        };
    }
}

/**
 * Creates an audit log entry for admin actions
 */
export async function logAdminAction(
    actorId: string,
    eventType: string,
    targetId?: string,
    metadata?: Record<string, any>,
    ipAddress?: string
): Promise<void> {
    try {
        const supabaseAdmin = createAdminClient();
        
        await supabaseAdmin.from('audit_logs').insert({
            event_type: eventType,
            actor_id: actorId,
            target_id: targetId,
            metadata: metadata || {},
            ip_address: ipAddress,
        });
    } catch (error) {
        console.error('Failed to log admin action:', error);
        // Don't throw - audit logging shouldn't break the main operation
    }
}

/**
 * Helper to get client IP from request
 */
export function getClientIP(request: Request): string | undefined {
    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded) {
        return forwarded.split(',')[0].trim();
    }
    return request.headers.get('x-real-ip') || undefined;
}
