"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { EventState, Cluster, Announcement, Profile } from '@/lib/types/OnlyFoundersEvent';
import type { RealtimeChannel } from '@supabase/supabase-js';

interface AdminEventState {
    // Global event state
    eventState: EventState | null;
    isEventFrozen: boolean;
    
    // Current user's cluster (for cluster monitors)
    currentCluster: Cluster | null;
    
    // Announcements
    announcements: Announcement[];
    
    // Loading states
    isLoading: boolean;
    lastUpdate: Date | null;
    
    // Actions
    refreshState: () => Promise<void>;
    freezeEvent: (reason?: string) => Promise<boolean>;
    unfreezeEvent: () => Promise<boolean>;
    createAnnouncement: (title: string, message: string, priority?: string) => Promise<boolean>;
}

const AdminEventContext = createContext<AdminEventState | undefined>(undefined);

interface AdminEventProviderProps {
    children: ReactNode;
}

export function AdminEventProvider({ children }: AdminEventProviderProps) {
    const supabase = createClient();
    
    const [eventState, setEventState] = useState<EventState | null>(null);
    const [currentCluster, setCurrentCluster] = useState<Cluster | null>(null);
    const [announcements, setAnnouncements] = useState<Announcement[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
    const [channel, setChannel] = useState<RealtimeChannel | null>(null);

    // Fetch event state and cluster
    const refreshState = useCallback(async () => {
        try {
            // Fetch session data (includes event state and announcements)
            const sessionRes = await fetch('/api/session');
            if (sessionRes.ok) {
                const sessionData = await sessionRes.json();
                setEventState(sessionData.eventState);
                setAnnouncements(sessionData.announcements || []);
            }

            // Fetch user's cluster if they're a cluster monitor
            const userRes = await fetch('/api/auth/me');
            if (userRes.ok) {
                const userData = await userRes.json();
                const profile = userData.user?.profile;
                
                if (profile?.role === 'cluster_monitor') {
                    const clusterRes = await fetch('/api/clusters?admin=true');
                    if (clusterRes.ok) {
                        const clusterData = await clusterRes.json();
                        setCurrentCluster(clusterData.clusters?.[0] || null);
                    }
                }
            }

            setLastUpdate(new Date());
        } catch (error) {
            console.error('Failed to refresh admin state:', error);
        } finally {
            setIsLoading(false);
        }
    }, []);

    // Freeze event (kill switch)
    const freezeEvent = useCallback(async (reason?: string): Promise<boolean> => {
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'freeze',
                    data: { reason }
                })
            });

            if (res.ok) {
                await refreshState();
                return true;
            }
            return false;
        } catch (error) {
            console.error('Failed to freeze event:', error);
            return false;
        }
    }, [refreshState]);

    // Unfreeze event
    const unfreezeEvent = useCallback(async (): Promise<boolean> => {
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'unfreeze'
                })
            });

            if (res.ok) {
                await refreshState();
                return true;
            }
            return false;
        } catch (error) {
            console.error('Failed to unfreeze event:', error);
            return false;
        }
    }, [refreshState]);

    // Create announcement
    const createAnnouncement = useCallback(async (
        title: string, 
        message: string, 
        priority: string = 'normal'
    ): Promise<boolean> => {
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'announce',
                    data: { title, message, priority }
                })
            });

            if (res.ok) {
                await refreshState();
                return true;
            }
            return false;
        } catch (error) {
            console.error('Failed to create announcement:', error);
            return false;
        }
    }, [refreshState]);

    // Set up real-time subscriptions
    useEffect(() => {
        refreshState();

        // Subscribe to event state changes
        const newChannel = supabase
            .channel('admin-event-state')
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'event_state'
            }, (payload) => {
                console.log('Event state changed:', payload);
                refreshState();
            })
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'announcements'
            }, (payload) => {
                console.log('Announcement changed:', payload);
                refreshState();
            })
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'clusters'
            }, (payload) => {
                console.log('Cluster changed:', payload);
                refreshState();
            })
            .subscribe();

        setChannel(newChannel);

        return () => {
            if (newChannel) {
                supabase.removeChannel(newChannel);
            }
        };
    }, [supabase, refreshState]);

    const value: AdminEventState = {
        eventState,
        isEventFrozen: eventState?.is_frozen || false,
        currentCluster,
        announcements,
        isLoading,
        lastUpdate,
        refreshState,
        freezeEvent,
        unfreezeEvent,
        createAnnouncement
    };

    return (
        <AdminEventContext.Provider value={value}>
            {children}
        </AdminEventContext.Provider>
    );
}

export function useAdminEvent(): AdminEventState {
    const context = useContext(AdminEventContext);
    if (context === undefined) {
        throw new Error('useAdminEvent must be used within an AdminEventProvider');
    }
    return context;
}

// Hook for checking if event is frozen (can be used in any component)
export function useEventFrozenStatus(): boolean {
    const context = useContext(AdminEventContext);
    return context?.isEventFrozen ?? false;
}
