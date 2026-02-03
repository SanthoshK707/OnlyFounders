"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
    Users,
    Play,
    Pause,
    Settings,
    ChevronRight,
    AlertTriangle,
    Loader2,
    Plus,
    MapPin,
    Clock
} from "lucide-react";
import ClusterMonitorBottomNav from "../../components/ClusterMonitorBottomNav";
import type { Cluster, Team } from "@/lib/types/OnlyFoundersEvent";

interface ClusterWithStats extends Cluster {
    teams?: Team[];
    teamsCount?: number;
    activePitch?: string;
    completedPitches?: number;
}

export default function ClustersPage() {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [clusters, setClusters] = useState<ClusterWithStats[]>([]);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [newClusterName, setNewClusterName] = useState("");
    const [newClusterLocation, setNewClusterLocation] = useState("");
    const [isCreating, setIsCreating] = useState(false);

    const fetchData = useCallback(async () => {
        try {
            // Check auth
            const userRes = await fetch('/api/auth/me');
            if (!userRes.ok) {
                router.push('/auth/login');
                return;
            }
            const userData = await userRes.json();
            const userProfile = userData.user?.profile;
            
            if (!userProfile || (userProfile.role !== 'cluster_monitor' && userProfile.role !== 'super_admin')) {
                router.push('/dashboard');
                return;
            }
            
            setIsSuperAdmin(userProfile.role === 'super_admin');

            // Fetch all clusters
            const clustersRes = await fetch('/api/clusters?include_teams=true&include_pitches=true');
            if (!clustersRes.ok) {
                throw new Error('Failed to fetch clusters');
            }
            const clustersData = await clustersRes.json();
            
            // Process clusters with stats
            const processedClusters = (clustersData.clusters || []).map((c: Cluster & { teams?: Team[], pitch_schedule?: any[] }) => ({
                ...c,
                teamsCount: c.teams?.length || 0,
                activePitch: c.current_pitching_team?.name,
                completedPitches: c.pitch_schedule?.filter((p: any) => p.status === 'completed').length || 0
            }));
            
            setClusters(processedClusters);
        } catch (err) {
            console.error('Failed to fetch data:', err);
            setError('Failed to load clusters');
        } finally {
            setLoading(false);
        }
    }, [router]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const handleCreateCluster = async () => {
        if (!newClusterName.trim()) return;
        
        setIsCreating(true);
        try {
            const res = await fetch('/api/clusters', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: newClusterName.trim(),
                    location: newClusterLocation.trim() || undefined
                })
            });

            if (!res.ok) {
                throw new Error('Failed to create cluster');
            }

            setShowCreateModal(false);
            setNewClusterName("");
            setNewClusterLocation("");
            fetchData();
        } catch (err) {
            console.error('Failed to create cluster:', err);
            setError('Failed to create cluster');
        } finally {
            setIsCreating(false);
        }
    };

    const getStageColor = (stage: string) => {
        switch (stage) {
            case 'pitching': return 'text-green-500 bg-green-500/10 border-green-500/30';
            case 'bidding': return 'text-blue-500 bg-blue-500/10 border-blue-500/30';
            case 'locked': return 'text-red-500 bg-red-500/10 border-red-500/30';
            case 'results_published': return 'text-primary bg-primary/10 border-primary/30';
            default: return 'text-gray-500 bg-gray-500/10 border-gray-500/30';
        }
    };

    if (loading) {
        return (
            <main className="min-h-screen bg-black text-white flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </main>
        );
    }

    return (
        <main className="min-h-screen bg-black text-white relative overflow-hidden pb-24">
            {/* Header */}
            <header className="px-4 py-4 border-b border-[#1A1A1A]">
                <div className="flex items-center justify-between mb-4">
                    <div>
                        <h1 className="text-xl font-serif text-white">Clusters</h1>
                        <p className="text-xs text-gray-500 font-mono">{clusters.length} ACTIVE</p>
                    </div>
                    
                    {isSuperAdmin && (
                        <button
                            onClick={() => setShowCreateModal(true)}
                            className="flex items-center gap-2 px-4 py-2 bg-primary text-black text-sm font-semibold hover:bg-primary-hover transition-colors"
                        >
                            <Plus className="w-4 h-4" />
                            New Cluster
                        </button>
                    )}
                </div>
            </header>

            <div className="px-4 py-4 space-y-4">
                {clusters.length === 0 ? (
                    <div className="text-center py-12">
                        <Users className="w-12 h-12 text-gray-700 mx-auto mb-4" />
                        <p className="text-gray-500">No clusters found</p>
                        {isSuperAdmin && (
                            <button
                                onClick={() => setShowCreateModal(true)}
                                className="mt-4 text-primary text-sm hover:underline"
                            >
                                Create your first cluster
                            </button>
                        )}
                    </div>
                ) : (
                    clusters.map((cluster) => (
                        <div
                            key={cluster.id}
                            className="border border-[#1A1A1A] bg-[#0A0A0A] p-4 hover:border-primary/30 transition-colors cursor-pointer"
                            onClick={() => router.push(`/cluster-monitor/clusters/${cluster.id}`)}
                        >
                            <div className="flex items-start justify-between mb-3">
                                <div>
                                    <h3 className="text-lg font-serif text-white mb-1">
                                        {cluster.name}
                                    </h3>
                                    {cluster.location && (
                                        <div className="flex items-center gap-1 text-xs text-gray-500">
                                            <MapPin className="w-3 h-3" />
                                            {cluster.location}
                                        </div>
                                    )}
                                </div>
                                
                                <span className={`px-3 py-1 text-xs font-mono border ${getStageColor(cluster.current_stage)}`}>
                                    {cluster.current_stage.toUpperCase().replace('_', ' ')}
                                </span>
                            </div>

                            {/* Stats Row */}
                            <div className="grid grid-cols-3 gap-4 mb-4">
                                <div>
                                    <span className="text-[10px] font-mono text-gray-600 block">TEAMS</span>
                                    <span className="text-lg font-semibold text-white">{cluster.teamsCount}</span>
                                </div>
                                <div>
                                    <span className="text-[10px] font-mono text-gray-600 block">COMPLETED</span>
                                    <span className="text-lg font-semibold text-primary">{cluster.completedPitches}</span>
                                </div>
                                <div>
                                    <span className="text-[10px] font-mono text-gray-600 block">PITCH TIME</span>
                                    <span className="text-lg font-semibold text-white">{Math.floor((cluster.pitch_duration_seconds || 180) / 60)}m</span>
                                </div>
                            </div>

                            {/* Active Pitch Indicator */}
                            {cluster.activePitch && (
                                <div className="flex items-center gap-2 px-3 py-2 bg-green-500/10 border border-green-500/30">
                                    <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                                    <span className="text-xs font-mono text-green-500">LIVE:</span>
                                    <span className="text-xs text-white">{cluster.activePitch}</span>
                                </div>
                            )}

                            {/* Monitor Info */}
                            {cluster.monitor && (
                                <div className="mt-3 pt-3 border-t border-[#1A1A1A] flex items-center gap-2">
                                    <div className="w-6 h-6 rounded-full bg-gray-800 flex items-center justify-center">
                                        <span className="text-xs text-primary">
                                            {cluster.monitor.full_name?.charAt(0) || 'M'}
                                        </span>
                                    </div>
                                    <span className="text-xs text-gray-500">
                                        Monitor: {cluster.monitor.full_name}
                                    </span>
                                </div>
                            )}

                            <ChevronRight className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-600" />
                        </div>
                    ))
                )}
            </div>

            {/* Create Cluster Modal */}
            {showCreateModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
                    <div className="bg-[#0A0A0A] border border-[#262626] p-6 w-full max-w-md">
                        <h2 className="text-lg font-serif text-white mb-6">Create Cluster</h2>
                        
                        <div className="space-y-4">
                            <div>
                                <label className="block text-[10px] text-gray-500 uppercase tracking-widest mb-2">
                                    Cluster Name *
                                </label>
                                <input
                                    type="text"
                                    value={newClusterName}
                                    onChange={(e) => setNewClusterName(e.target.value)}
                                    placeholder="e.g., Cluster Alpha"
                                    className="w-full bg-black border border-[#262626] text-white py-3 px-4 focus:outline-none focus:border-primary transition-colors text-sm"
                                />
                            </div>
                            
                            <div>
                                <label className="block text-[10px] text-gray-500 uppercase tracking-widest mb-2">
                                    Location
                                </label>
                                <input
                                    type="text"
                                    value={newClusterLocation}
                                    onChange={(e) => setNewClusterLocation(e.target.value)}
                                    placeholder="e.g., Hall A, Room 101"
                                    className="w-full bg-black border border-[#262626] text-white py-3 px-4 focus:outline-none focus:border-primary transition-colors text-sm"
                                />
                            </div>

                            <div className="flex gap-3 pt-4">
                                <button
                                    onClick={() => setShowCreateModal(false)}
                                    className="flex-1 border border-[#262626] text-gray-400 font-semibold py-3 hover:border-gray-500 transition-colors text-sm"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleCreateCluster}
                                    disabled={isCreating || !newClusterName.trim()}
                                    className="flex-1 bg-primary text-black font-semibold py-3 hover:bg-primary-hover transition-colors text-sm flex items-center justify-center disabled:opacity-50"
                                >
                                    {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Create'}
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
