"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
    Play,
    Pause,
    Square,
    RotateCcw,
    ChevronRight,
    GripVertical,
    Plus,
    User,
    LogOut,
    AlertTriangle,
    Loader2
} from "lucide-react";
import ClusterMonitorBottomNav from "../../components/ClusterMonitorBottomNav";
import { createClient } from "@/lib/supabase/client";
import type { Cluster, Team, PitchSchedule, Profile } from "@/lib/types/OnlyFoundersEvent";

interface PitchQueueItem {
    id: string;
    teamId: string;
    teamName: string;
    founders: string;
    domain?: string;
    position: number;
    status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
}

interface ActiveSession {
    teamId: string;
    teamName: string;
    domain: string;
    batch: string;
    stage: string;
    timerSeconds: number;
    isRunning: boolean;
    startTime?: Date;
}

export default function ClusterMonitorDashboard() {
    const router = useRouter();
    const supabase = createClient();
    const timerRef = useRef<NodeJS.Timeout | null>(null);
    
    // Core state
    const [loading, setLoading] = useState(true);
    const [cluster, setCluster] = useState<Cluster | null>(null);
    const [teams, setTeams] = useState<Team[]>([]);
    const [pitchSchedule, setPitchSchedule] = useState<PitchSchedule[]>([]);
    const [profile, setProfile] = useState<Profile | null>(null);
    
    // UI state
    const [activeSession, setActiveSession] = useState<ActiveSession | null>(null);
    const [pitchQueue, setPitchQueue] = useState<PitchQueueItem[]>([]);
    const [showAddTeam, setShowAddTeam] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Fetch data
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
            setProfile(userProfile);

            // Fetch cluster with teams and pitch schedule
            const clusterRes = await fetch('/api/clusters?admin=true&include_teams=true&include_pitches=true');
            if (!clusterRes.ok) {
                throw new Error('Failed to fetch cluster data');
            }
            const clusterData = await clusterRes.json();
            
            // For cluster monitors, they get their assigned cluster
            const clusterInfo = clusterData.clusters?.[0] || clusterData.cluster;
            
            if (!clusterInfo) {
                setError('No cluster assigned. Please contact a super admin.');
                setLoading(false);
                return;
            }

            setCluster(clusterInfo);
            setTeams(clusterInfo.teams || []);
            
            // Process pitch schedule into queue
            const schedule = clusterInfo.pitch_schedule || [];
            setPitchSchedule(schedule);
            
            // Build pitch queue from schedule
            const pendingPitches = schedule
                .filter((p: PitchSchedule) => p.status === 'scheduled')
                .sort((a: PitchSchedule, b: PitchSchedule) => (a.pitch_position || 0) - (b.pitch_position || 0))
                .map((p: PitchSchedule): PitchQueueItem => {
                    const team = clusterInfo.teams?.find((t: Team) => t.id === p.team_id);
                    const founders = team?.members?.map((m: Profile) => 
                        m.full_name.split(' ').map(n => n[0] + '.').join(' ')
                    ).join(' & ') || 'Unknown';
                    
                    return {
                        id: p.id,
                        teamId: p.team_id,
                        teamName: team?.name || 'Unknown Team',
                        founders,
                        domain: team?.domain,
                        position: p.pitch_position || 0,
                        status: p.status
                    };
                });
            
            setPitchQueue(pendingPitches);
            
            // Check for active pitch
            const activePitch = schedule.find((p: PitchSchedule) => p.status === 'in_progress');
            if (activePitch) {
                const team = clusterInfo.teams?.find((t: Team) => t.id === activePitch.team_id);
                const startTime = activePitch.actual_start ? new Date(activePitch.actual_start) : new Date();
                const elapsedMs = Date.now() - startTime.getTime();
                const remainingSeconds = Math.max(0, (clusterInfo.pitch_duration_seconds || 180) - Math.floor(elapsedMs / 1000));
                
                setActiveSession({
                    teamId: activePitch.team_id,
                    teamName: team?.name || 'Unknown Team',
                    domain: team?.domain || 'Startup',
                    batch: clusterInfo.name,
                    stage: 'Seed Stage',
                    timerSeconds: remainingSeconds,
                    isRunning: true,
                    startTime
                });
            }
            
        } catch (err) {
            console.error('Failed to fetch data:', err);
            setError('Failed to load dashboard data');
        } finally {
            setLoading(false);
        }
    }, [router]);

    // Timer logic
    useEffect(() => {
        if (activeSession?.isRunning && activeSession.timerSeconds > 0) {
            timerRef.current = setInterval(() => {
                setActiveSession(prev => {
                    if (!prev || !prev.isRunning) return prev;
                    const newSeconds = prev.timerSeconds - 1;
                    if (newSeconds <= 0) {
                        // Auto-stop when timer reaches 0
                        return { ...prev, timerSeconds: 0, isRunning: false };
                    }
                    return { ...prev, timerSeconds: newSeconds };
                });
            }, 1000);
        }
        
        return () => {
            if (timerRef.current) {
                clearInterval(timerRef.current);
            }
        };
    }, [activeSession?.isRunning, activeSession?.timerSeconds]);

    // Real-time subscriptions
    useEffect(() => {
        fetchData();

        // Subscribe to cluster changes
        const clusterChannel = supabase
            .channel('cluster-changes')
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'clusters'
            }, () => {
                fetchData();
            })
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'pitch_schedule'
            }, () => {
                fetchData();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(clusterChannel);
        };
    }, [fetchData, supabase]);

    // Format timer display
    const formatTime = (seconds: number): { minutes: string; secs: string } => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return {
            minutes: mins.toString().padStart(2, '0'),
            secs: secs.toString().padStart(2, '0')
        };
    };

    // Start a pitch
    const handleStartPitch = async (teamId: string) => {
        setIsProcessing(true);
        try {
            const res = await fetch('/api/clusters', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'start_pitch',
                    clusterId: cluster?.id,
                    data: { teamId }
                })
            });

            if (!res.ok) {
                throw new Error('Failed to start pitch');
            }

            const team = teams.find(t => t.id === teamId);
            setActiveSession({
                teamId,
                teamName: team?.name || 'Unknown Team',
                domain: team?.domain || 'Startup',
                batch: cluster?.name || 'Batch',
                stage: 'Seed Stage',
                timerSeconds: cluster?.pitch_duration_seconds || 180,
                isRunning: true,
                startTime: new Date()
            });

            // Remove from queue
            setPitchQueue(prev => prev.filter(p => p.teamId !== teamId));
        } catch (err) {
            console.error('Failed to start pitch:', err);
            setError('Failed to start pitch');
        } finally {
            setIsProcessing(false);
        }
    };

    // Stop/Complete pitch
    const handleStopPitch = async (markComplete = true) => {
        if (!activeSession) return;
        
        setIsProcessing(true);
        try {
            const res = await fetch('/api/clusters', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'stop_pitch',
                    clusterId: cluster?.id,
                    data: { 
                        teamId: activeSession.teamId,
                        markComplete 
                    }
                })
            });

            if (!res.ok) {
                throw new Error('Failed to stop pitch');
            }

            setActiveSession(null);
            fetchData(); // Refresh data
        } catch (err) {
            console.error('Failed to stop pitch:', err);
            setError('Failed to stop pitch');
        } finally {
            setIsProcessing(false);
        }
    };

    // Pause/Resume timer
    const handlePauseResume = () => {
        setActiveSession(prev => {
            if (!prev) return prev;
            return { ...prev, isRunning: !prev.isRunning };
        });
    };

    // Reset timer
    const handleResetTimer = () => {
        setActiveSession(prev => {
            if (!prev) return prev;
            return { 
                ...prev, 
                timerSeconds: cluster?.pitch_duration_seconds || 180,
                isRunning: false 
            };
        });
    };

    // Promote next in queue
    const handlePromoteNext = async () => {
        if (pitchQueue.length === 0 || activeSession) return;
        await handleStartPitch(pitchQueue[0].teamId);
    };

    // Handle logout
    const handleLogout = async () => {
        await fetch('/api/auth/logout', { method: 'POST' });
        router.push('/auth/login');
    };

    // Loading state
    if (loading) {
        return (
            <main className="min-h-screen bg-black text-white flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </main>
        );
    }

    // Error state
    if (error && !cluster) {
        return (
            <main className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6">
                <AlertTriangle className="w-12 h-12 text-primary mb-4" />
                <h1 className="text-xl font-serif mb-2">Dashboard Unavailable</h1>
                <p className="text-gray-500 text-center mb-6">{error}</p>
                <button
                    onClick={() => router.push('/dashboard')}
                    className="bg-primary text-black px-6 py-2 font-semibold"
                >
                    Go Back
                </button>
            </main>
        );
    }

    const time = activeSession ? formatTime(activeSession.timerSeconds) : { minutes: '00', secs: '00' };
    const pendingCount = pitchQueue.length;

    return (
        <main className="min-h-screen bg-black text-white relative overflow-hidden pb-24">
            {/* Header */}
            <header className="px-4 py-3 flex items-center justify-between border-b border-[#1A1A1A]">
                <div className="flex items-center gap-3">
                    {/* Logo */}
                    <div className="flex items-center gap-1">
                        <div className="text-primary">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
                            </svg>
                        </div>
                        <div>
                            <h1 className="text-sm font-bold tracking-wide">ONLYFOUNDERS</h1>
                            <p className="text-[10px] text-gray-500 font-mono tracking-widest">CLUSTER MONITOR</p>
                        </div>
                    </div>
                </div>
                
                <div className="flex items-center gap-3">
                    {/* Cluster Badge */}
                    <div className="px-3 py-1 border border-[#333] bg-[#0A0A0A] text-xs font-mono text-gray-400">
                        {cluster?.name || 'ALPHA-1'}
                    </div>
                    
                    {/* Profile */}
                    <button 
                        onClick={handleLogout}
                        className="w-9 h-9 rounded-full bg-gray-800 border border-[#333] flex items-center justify-center overflow-hidden"
                    >
                        {profile?.photo_url ? (
                            <img src={profile.photo_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                            <User className="w-4 h-4 text-gray-500" />
                        )}
                    </button>
                </div>
            </header>

            <div className="px-4 py-4">
                {/* Active Session Section */}
                <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-mono text-gray-500 tracking-widest">ACTIVE SESSION</span>
                    {activeSession && (
                        <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                            <span className="text-xs font-mono text-red-500">LIVE PITCH</span>
                        </div>
                    )}
                </div>

                {/* Main Pitch Card */}
                <div className="relative border border-primary/40 bg-[#0A0A0A] p-6 mb-6">
                    {/* Corner Decorations */}
                    <div className="absolute top-0 left-0 w-3 h-3 border-t border-l border-primary" />
                    <div className="absolute top-0 right-0 w-3 h-3 border-t border-r border-primary" />
                    <div className="absolute bottom-0 left-0 w-3 h-3 border-b border-l border-primary" />
                    <div className="absolute bottom-0 right-0 w-3 h-3 border-b border-r border-primary" />

                    {activeSession ? (
                        <>
                            {/* Batch & Stage Badge */}
                            <div className="flex justify-center mb-4">
                                <div className="px-4 py-1 bg-[#1A1A1A] border border-[#333] text-xs font-mono">
                                    {activeSession.batch} • {activeSession.stage.toUpperCase()}
                                </div>
                            </div>

                            {/* Team Name */}
                            <h2 className="text-3xl font-serif italic text-center text-white mb-2">
                                {activeSession.teamName}
                            </h2>

                            {/* Pitching Domain */}
                            <p className="text-center text-gray-500 text-sm mb-6">
                                Pitching: {activeSession.domain}
                            </p>

                            {/* Timer Display */}
                            <div className="flex items-center justify-center gap-1 mb-6">
                                <span className="text-7xl font-mono font-bold text-white tracking-tighter">
                                    {time.minutes}
                                </span>
                                <span className="text-7xl font-mono text-gray-600">:</span>
                                <span className="text-7xl font-mono font-bold text-gray-400 tracking-tighter">
                                    {time.secs}
                                </span>
                            </div>

                            {/* Timer Controls */}
                            <div className="flex items-center justify-center gap-3">
                                {/* Reset Button */}
                                <button
                                    onClick={handleResetTimer}
                                    disabled={isProcessing}
                                    className="w-20 h-14 bg-[#1A1A1A] border border-[#333] flex items-center justify-center hover:border-gray-500 transition-colors disabled:opacity-50"
                                >
                                    <RotateCcw className="w-5 h-5 text-gray-400" />
                                </button>

                                {/* Pause/Play Button */}
                                <button
                                    onClick={handlePauseResume}
                                    disabled={isProcessing}
                                    className="w-28 h-14 bg-primary flex items-center justify-center hover:bg-primary-hover transition-colors disabled:opacity-50"
                                >
                                    {activeSession.isRunning ? (
                                        <Pause className="w-6 h-6 text-black" />
                                    ) : (
                                        <Play className="w-6 h-6 text-black" />
                                    )}
                                </button>

                                {/* Stop Button */}
                                <button
                                    onClick={() => handleStopPitch(true)}
                                    disabled={isProcessing}
                                    className="w-20 h-14 bg-[#1A1A1A] border border-[#333] flex items-center justify-center hover:border-red-500 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                                >
                                    <Square className="w-5 h-5 text-gray-400" />
                                </button>
                            </div>
                        </>
                    ) : (
                        <div className="py-12 text-center">
                            <p className="text-gray-500 text-sm mb-4">No active pitch session</p>
                            {pitchQueue.length > 0 && (
                                <button
                                    onClick={handlePromoteNext}
                                    disabled={isProcessing}
                                    className="bg-primary text-black px-6 py-2 font-semibold text-sm hover:bg-primary-hover transition-colors disabled:opacity-50"
                                >
                                    Start Next Pitch
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Pitch Queue Section */}
                <div className="flex items-center justify-between mb-4">
                    <h3 className="font-serif italic text-lg text-white">Pitch Queue</h3>
                    <span className="text-xs font-mono text-red-500 tracking-wider">
                        [{pendingCount} PENDING]
                    </span>
                </div>

                {/* Queue List */}
                <div className="space-y-3 mb-4">
                    {pitchQueue.length === 0 ? (
                        <div className="text-center py-8 text-gray-600 text-sm">
                            No teams in queue
                        </div>
                    ) : (
                        pitchQueue.map((item, index) => (
                            <div
                                key={item.id}
                                className={`border ${index === 0 ? 'border-l-primary border-l-2' : 'border-[#1A1A1A]'} bg-[#0A0A0A] p-4`}
                            >
                                <div className="flex items-center justify-between">
                                    <div>
                                        {/* Position Label */}
                                        <span className="text-[10px] font-mono text-red-500 tracking-widest block mb-1">
                                            {index === 0 ? 'UP NEXT' : 'ON DECK'}
                                        </span>
                                        
                                        {/* Team Name */}
                                        <h4 className="text-lg font-serif text-white mb-1">
                                            {item.teamName}
                                        </h4>
                                        
                                        {/* Founders */}
                                        <p className="text-xs font-mono text-gray-500">
                                            Founders: {item.founders}
                                        </p>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {index === 0 ? (
                                            <button
                                                onClick={() => handleStartPitch(item.teamId)}
                                                disabled={isProcessing || !!activeSession}
                                                className="w-10 h-10 border border-[#333] flex items-center justify-center hover:border-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                                            >
                                                <ChevronRight className="w-5 h-5 text-gray-400" />
                                            </button>
                                        ) : (
                                            <button className="w-10 h-10 border border-[#1A1A1A] flex items-center justify-center cursor-grab">
                                                <GripVertical className="w-4 h-4 text-gray-600" />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {/* Add Ad-hoc Team Button */}
                <button
                    onClick={() => setShowAddTeam(true)}
                    className="w-full border border-dashed border-[#333] py-4 flex items-center justify-center gap-2 text-gray-500 hover:border-primary hover:text-primary transition-colors"
                >
                    <Plus className="w-4 h-4" />
                    <span className="text-xs font-mono tracking-widest">ADD AD-HOC TEAM</span>
                </button>
            </div>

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
