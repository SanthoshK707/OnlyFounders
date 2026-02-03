"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
    Shield,
    Power,
    AlertTriangle,
    RefreshCw,
    Users,
    MapPin,
    Clock,
    Loader2,
    Megaphone,
    Activity,
    Lock,
    Unlock,
    ChevronRight,
    Play,
    Pause
} from "lucide-react";
import ClusterMonitorBottomNav from "../../components/ClusterMonitorBottomNav";
import { createClient } from "@/lib/supabase/client";
import type { EventState, Cluster, Announcement } from "@/lib/types/OnlyFoundersEvent";

export default function SuperAdminSystemPage() {
    const router = useRouter();
    const supabase = createClient();
    
    const [loading, setLoading] = useState(true);
    const [eventState, setEventState] = useState<EventState | null>(null);
    const [clusters, setClusters] = useState<Cluster[]>([]);
    const [announcements, setAnnouncements] = useState<Announcement[]>([]);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    
    // UI states
    const [isProcessing, setIsProcessing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showFreezeConfirm, setShowFreezeConfirm] = useState(false);
    const [freezeReason, setFreezeReason] = useState("");
    const [showAnnouncementModal, setShowAnnouncementModal] = useState(false);
    const [announcementTitle, setAnnouncementTitle] = useState("");
    const [announcementMessage, setAnnouncementMessage] = useState("");
    const [announcementPriority, setAnnouncementPriority] = useState<"normal" | "high" | "urgent">("normal");

    const fetchData = useCallback(async () => {
        try {
            // Check auth
            const userRes = await fetch('/api/auth/me');
            if (!userRes.ok) {
                router.push('/auth/login');
                return;
            }
            const userData = await userRes.json();
            const profile = userData.user?.profile;
            
            if (!profile || profile.role !== 'super_admin') {
                // Allow cluster monitors to see limited view
                if (profile?.role === 'cluster_monitor') {
                    router.push('/cluster-monitor/dashboard');
                } else {
                    router.push('/dashboard');
                }
                return;
            }
            setIsSuperAdmin(true);

            // Fetch session/event state
            const sessionRes = await fetch('/api/session');
            if (sessionRes.ok) {
                const sessionData = await sessionRes.json();
                setEventState(sessionData.eventState);
                setAnnouncements(sessionData.announcements || []);
            }

            // Fetch all clusters
            const clustersRes = await fetch('/api/clusters?include_teams=true');
            if (clustersRes.ok) {
                const clustersData = await clustersRes.json();
                setClusters(clustersData.clusters || []);
            }
        } catch (err) {
            console.error('Failed to fetch data:', err);
            setError('Failed to load system data');
        } finally {
            setLoading(false);
        }
    }, [router]);

    useEffect(() => {
        fetchData();

        // Real-time subscription
        const channel = supabase
            .channel('super-admin-updates')
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'event_state'
            }, () => fetchData())
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'clusters'
            }, () => fetchData())
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'announcements'
            }, () => fetchData())
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [fetchData, supabase]);

    // Handle Kill Switch
    const handleFreeze = async () => {
        setIsProcessing(true);
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'freeze',
                    data: { reason: freezeReason || 'Emergency freeze activated by super admin' }
                })
            });

            if (!res.ok) throw new Error('Failed to freeze event');
            
            setShowFreezeConfirm(false);
            setFreezeReason("");
            fetchData();
        } catch (err) {
            setError('Failed to activate kill switch');
        } finally {
            setIsProcessing(false);
        }
    };

    const handleUnfreeze = async () => {
        setIsProcessing(true);
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'unfreeze' })
            });

            if (!res.ok) throw new Error('Failed to unfreeze event');
            fetchData();
        } catch (err) {
            setError('Failed to deactivate kill switch');
        } finally {
            setIsProcessing(false);
        }
    };

    // Handle Announcement
    const handleCreateAnnouncement = async () => {
        if (!announcementTitle.trim() || !announcementMessage.trim()) return;
        
        setIsProcessing(true);
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'announce',
                    data: {
                        title: announcementTitle,
                        message: announcementMessage,
                        priority: announcementPriority
                    }
                })
            });

            if (!res.ok) throw new Error('Failed to create announcement');
            
            setShowAnnouncementModal(false);
            setAnnouncementTitle("");
            setAnnouncementMessage("");
            setAnnouncementPriority("normal");
            fetchData();
        } catch (err) {
            setError('Failed to create announcement');
        } finally {
            setIsProcessing(false);
        }
    };

    // Handle Stage Change
    const handleSetStage = async (stage: string) => {
        setIsProcessing(true);
        try {
            const res = await fetch('/api/session', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'set_stage',
                    data: { stage }
                })
            });

            if (!res.ok) throw new Error('Failed to change stage');
            fetchData();
        } catch (err) {
            setError('Failed to change event stage');
        } finally {
            setIsProcessing(false);
        }
    };

    if (loading) {
        return (
            <main className="min-h-screen bg-black text-white flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </main>
        );
    }

    const totalTeams = clusters.reduce((sum, c) => sum + ((c as any).teams?.length || 0), 0);
    const activeClusters = clusters.filter(c => c.current_stage === 'pitching').length;
    const isFrozen = eventState?.is_frozen || false;

    return (
        <main className="min-h-screen bg-black text-white relative overflow-hidden pb-24">
            {/* Header */}
            <header className="px-4 py-4 border-b border-[#1A1A1A]">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <Shield className="w-6 h-6 text-primary" />
                        <div>
                            <h1 className="text-lg font-bold">System Control</h1>
                            <p className="text-[10px] text-gray-500 font-mono tracking-widest">SUPER ADMIN</p>
                        </div>
                    </div>
                    
                    <button
                        onClick={fetchData}
                        disabled={isProcessing}
                        className="w-10 h-10 border border-[#262626] flex items-center justify-center hover:border-primary transition-colors"
                    >
                        <RefreshCw className={`w-4 h-4 text-gray-400 ${isProcessing ? 'animate-spin' : ''}`} />
                    </button>
                </div>
            </header>

            <div className="px-4 py-4">
                {/* Kill Switch - Most Important Control */}
                <div className={`border-2 ${isFrozen ? 'border-red-500 bg-red-500/10' : 'border-[#262626] bg-[#0A0A0A]'} p-4 mb-6`}>
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                            <Power className={`w-6 h-6 ${isFrozen ? 'text-red-500' : 'text-gray-400'}`} />
                            <div>
                                <h2 className="font-bold text-white">Kill Switch</h2>
                                <p className="text-xs text-gray-500">Emergency event freeze</p>
                            </div>
                        </div>
                        
                        <span className={`px-3 py-1 text-xs font-mono ${isFrozen ? 'text-red-500 bg-red-500/20' : 'text-green-500 bg-green-500/20'}`}>
                            {isFrozen ? 'FROZEN' : 'ACTIVE'}
                        </span>
                    </div>

                    {isFrozen ? (
                        <div>
                            <p className="text-sm text-red-400 mb-4">
                                Event frozen at {eventState?.frozen_at ? new Date(eventState.frozen_at).toLocaleString() : 'Unknown time'}
                            </p>
                            <button
                                onClick={handleUnfreeze}
                                disabled={isProcessing}
                                className="w-full bg-green-600 text-white py-3 font-semibold hover:bg-green-500 transition-colors flex items-center justify-center gap-2"
                            >
                                <Unlock className="w-5 h-5" />
                                UNFREEZE EVENT
                            </button>
                        </div>
                    ) : (
                        <button
                            onClick={() => setShowFreezeConfirm(true)}
                            disabled={isProcessing}
                            className="w-full bg-red-600 text-white py-3 font-semibold hover:bg-red-500 transition-colors flex items-center justify-center gap-2"
                        >
                            <Lock className="w-5 h-5" />
                            ACTIVATE KILL SWITCH
                        </button>
                    )}
                </div>

                {/* Event Stage Control */}
                <div className="border border-[#262626] bg-[#0A0A0A] p-4 mb-6">
                    <h3 className="text-sm font-mono text-gray-500 mb-3">EVENT STAGE</h3>
                    <div className="grid grid-cols-3 gap-2">
                        {['onboarding', 'pitching', 'bidding', 'locked', 'results_published'].map((stage) => (
                            <button
                                key={stage}
                                onClick={() => handleSetStage(stage)}
                                disabled={isProcessing || isFrozen}
                                className={`py-2 px-3 text-xs font-mono transition-colors ${
                                    eventState?.current_stage === stage
                                        ? 'bg-primary text-black'
                                        : 'bg-[#1A1A1A] text-gray-400 hover:bg-[#262626]'
                                } disabled:opacity-50`}
                            >
                                {stage.replace('_', ' ').toUpperCase()}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Quick Stats */}
                <div className="grid grid-cols-2 gap-3 mb-6">
                    <div className="border border-[#262626] bg-[#0A0A0A] p-4">
                        <div className="flex items-center gap-2 mb-2">
                            <Users className="w-4 h-4 text-primary" />
                            <span className="text-[10px] font-mono text-gray-500">TOTAL TEAMS</span>
                        </div>
                        <p className="text-2xl font-bold text-white">{totalTeams}</p>
                    </div>
                    
                    <div className="border border-[#262626] bg-[#0A0A0A] p-4">
                        <div className="flex items-center gap-2 mb-2">
                            <Activity className="w-4 h-4 text-green-500" />
                            <span className="text-[10px] font-mono text-gray-500">ACTIVE CLUSTERS</span>
                        </div>
                        <p className="text-2xl font-bold text-white">{activeClusters}/{clusters.length}</p>
                    </div>
                </div>

                {/* Clusters Overview */}
                <div className="mb-6">
                    <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-mono text-gray-500">CLUSTERS</h3>
                        <button
                            onClick={() => router.push('/cluster-monitor/clusters')}
                            className="text-xs text-primary hover:underline"
                        >
                            Manage All
                        </button>
                    </div>
                    
                    <div className="space-y-2">
                        {clusters.slice(0, 3).map((cluster) => (
                            <div
                                key={cluster.id}
                                className="border border-[#1A1A1A] bg-[#0A0A0A] p-3 flex items-center justify-between"
                            >
                                <div>
                                    <h4 className="font-semibold text-white">{cluster.name}</h4>
                                    <p className="text-xs text-gray-500">{(cluster as any).teams?.length || 0} teams</p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className={`w-2 h-2 rounded-full ${
                                        cluster.current_stage === 'pitching' ? 'bg-green-500 animate-pulse' : 'bg-gray-600'
                                    }`} />
                                    <ChevronRight className="w-4 h-4 text-gray-600" />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Quick Actions */}
                <div className="space-y-3">
                    <button
                        onClick={() => setShowAnnouncementModal(true)}
                        disabled={isProcessing}
                        className="w-full border border-[#262626] bg-[#0A0A0A] p-4 flex items-center gap-4 hover:border-primary transition-colors"
                    >
                        <Megaphone className="w-5 h-5 text-primary" />
                        <div className="text-left">
                            <h4 className="font-semibold text-white">Broadcast Announcement</h4>
                            <p className="text-xs text-gray-500">Send message to all participants</p>
                        </div>
                    </button>
                </div>

                {/* Recent Announcements */}
                {announcements.length > 0 && (
                    <div className="mt-6">
                        <h3 className="text-sm font-mono text-gray-500 mb-3">RECENT ANNOUNCEMENTS</h3>
                        <div className="space-y-2">
                            {announcements.slice(0, 3).map((ann) => (
                                <div key={ann.id} className="border border-[#1A1A1A] bg-[#0A0A0A] p-3">
                                    <div className="flex items-center gap-2 mb-1">
                                        <span className={`w-2 h-2 rounded-full ${
                                            ann.priority === 'urgent' ? 'bg-red-500' :
                                            ann.priority === 'high' ? 'bg-yellow-500' : 'bg-gray-500'
                                        }`} />
                                        <h4 className="text-sm font-semibold text-white">{ann.title}</h4>
                                    </div>
                                    <p className="text-xs text-gray-500 truncate">{ann.message}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Kill Switch Confirmation Modal */}
            {showFreezeConfirm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90">
                    <div className="bg-[#0A0A0A] border-2 border-red-500 p-6 w-full max-w-md">
                        <div className="flex items-center gap-3 mb-4">
                            <AlertTriangle className="w-8 h-8 text-red-500" />
                            <h2 className="text-xl font-bold text-red-500">Confirm Kill Switch</h2>
                        </div>
                        
                        <p className="text-gray-400 mb-4">
                            This will immediately freeze all event activities across all clusters. 
                            All bidding will be locked and pitches will be paused.
                        </p>
                        
                        <div className="mb-4">
                            <label className="block text-[10px] text-gray-500 uppercase tracking-widest mb-2">
                                Reason (optional)
                            </label>
                            <input
                                type="text"
                                value={freezeReason}
                                onChange={(e) => setFreezeReason(e.target.value)}
                                placeholder="e.g., Technical issues, Emergency..."
                                className="w-full bg-black border border-[#262626] text-white py-3 px-4 focus:outline-none focus:border-red-500 text-sm"
                            />
                        </div>

                        <div className="flex gap-3">
                            <button
                                onClick={() => setShowFreezeConfirm(false)}
                                className="flex-1 border border-[#262626] text-gray-400 py-3 font-semibold hover:border-gray-500 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleFreeze}
                                disabled={isProcessing}
                                className="flex-1 bg-red-600 text-white py-3 font-semibold hover:bg-red-500 transition-colors flex items-center justify-center"
                            >
                                {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : 'CONFIRM FREEZE'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Announcement Modal */}
            {showAnnouncementModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90">
                    <div className="bg-[#0A0A0A] border border-[#262626] p-6 w-full max-w-md">
                        <h2 className="text-lg font-serif text-white mb-6">Create Announcement</h2>
                        
                        <div className="space-y-4">
                            <div>
                                <label className="block text-[10px] text-gray-500 uppercase tracking-widest mb-2">
                                    Title *
                                </label>
                                <input
                                    type="text"
                                    value={announcementTitle}
                                    onChange={(e) => setAnnouncementTitle(e.target.value)}
                                    placeholder="Announcement title..."
                                    className="w-full bg-black border border-[#262626] text-white py-3 px-4 focus:outline-none focus:border-primary text-sm"
                                />
                            </div>
                            
                            <div>
                                <label className="block text-[10px] text-gray-500 uppercase tracking-widest mb-2">
                                    Message *
                                </label>
                                <textarea
                                    value={announcementMessage}
                                    onChange={(e) => setAnnouncementMessage(e.target.value)}
                                    placeholder="Your message..."
                                    rows={4}
                                    className="w-full bg-black border border-[#262626] text-white py-3 px-4 focus:outline-none focus:border-primary text-sm resize-none"
                                />
                            </div>
                            
                            <div>
                                <label className="block text-[10px] text-gray-500 uppercase tracking-widest mb-2">
                                    Priority
                                </label>
                                <div className="flex gap-2">
                                    {(['normal', 'high', 'urgent'] as const).map((p) => (
                                        <button
                                            key={p}
                                            onClick={() => setAnnouncementPriority(p)}
                                            className={`flex-1 py-2 text-xs font-mono transition-colors ${
                                                announcementPriority === p
                                                    ? p === 'urgent' ? 'bg-red-500 text-white' :
                                                      p === 'high' ? 'bg-yellow-500 text-black' :
                                                      'bg-primary text-black'
                                                    : 'bg-[#1A1A1A] text-gray-400'
                                            }`}
                                        >
                                            {p.toUpperCase()}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="flex gap-3 pt-4">
                                <button
                                    onClick={() => setShowAnnouncementModal(false)}
                                    className="flex-1 border border-[#262626] text-gray-400 py-3 font-semibold hover:border-gray-500 transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleCreateAnnouncement}
                                    disabled={isProcessing || !announcementTitle.trim() || !announcementMessage.trim()}
                                    className="flex-1 bg-primary text-black py-3 font-semibold hover:bg-primary-hover transition-colors flex items-center justify-center disabled:opacity-50"
                                >
                                    {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Broadcast'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Bottom Navigation */}
            <ClusterMonitorBottomNav />

            {/* Error Toast */}
            {error && (
                <div className="fixed top-4 left-4 right-4 bg-red-500/10 border border-red-500 p-4 z-50">
                    <div className="flex items-center gap-3">
                        <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0" />
                        <p className="text-sm text-red-400">{error}</p>
                        <button 
                            onClick={() => setError(null)}
                            className="ml-auto text-red-400 hover:text-red-300"
                        >
                            ×
                        </button>
                    </div>
                </div>
            )}
        </main>
    );
}
