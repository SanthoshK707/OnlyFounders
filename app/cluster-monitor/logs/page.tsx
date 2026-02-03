"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
    FileText,
    Clock,
    User,
    Shield,
    Play,
    Pause,
    Lock,
    Unlock,
    Megaphone,
    RefreshCw,
    Loader2,
    AlertTriangle,
    ChevronDown,
    Filter
} from "lucide-react";
import ClusterMonitorBottomNav from "../../components/ClusterMonitorBottomNav";
import { createClient } from "@/lib/supabase/client";
import type { AuditLog, AdminAction } from "@/lib/types/OnlyFoundersEvent";

type EnrichedAuditLog = AuditLog & {
    actor?: {
        full_name: string;
        role: string;
    };
};

const actionIcons: Record<string, typeof Play> = {
    'pitch_started': Play,
    'pitch_completed': Pause,
    'pitch_cancelled': Pause,
    'pitch_skipped': Pause,
    'event_frozen': Lock,
    'event_unfrozen': Unlock,
    'announcement_created': Megaphone,
    'bidding_opened': Unlock,
    'bidding_closed': Lock,
};

const actionColors: Record<string, string> = {
    'pitch_started': 'text-green-500 bg-green-500/10',
    'pitch_completed': 'text-blue-500 bg-blue-500/10',
    'pitch_cancelled': 'text-orange-500 bg-orange-500/10',
    'pitch_skipped': 'text-gray-500 bg-gray-500/10',
    'event_frozen': 'text-red-500 bg-red-500/10',
    'event_unfrozen': 'text-green-500 bg-green-500/10',
    'announcement_created': 'text-primary bg-primary/10',
    'bidding_opened': 'text-green-500 bg-green-500/10',
    'bidding_closed': 'text-red-500 bg-red-500/10',
    'team_state_override': 'text-red-500 bg-red-500/10',
    'cluster_stage_changed': 'text-blue-500 bg-blue-500/10',
};

export default function LogsPage() {
    const router = useRouter();
    const supabase = createClient();
    
    const [loading, setLoading] = useState(true);
    const [logs, setLogs] = useState<EnrichedAuditLog[]>([]);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<string>("all");
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [expandedLog, setExpandedLog] = useState<string | null>(null);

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
            
            if (!profile || (profile.role !== 'cluster_monitor' && profile.role !== 'super_admin')) {
                router.push('/dashboard');
                return;
            }
            setIsSuperAdmin(profile.role === 'super_admin');

            // Fetch audit logs directly from Supabase
            // Super admins can see all logs, cluster monitors see limited
            let query = supabase
                .from('audit_logs')
                .select(`
                    *,
                    actor:profiles!audit_logs_actor_id_fkey(full_name, role)
                `)
                .order('created_at', { ascending: false })
                .limit(100);

            // Filter for admin-related actions
            query = query.in('event_type', [
                'event_frozen', 'event_unfrozen', 'event_stage_changed',
                'event_timeline_updated', 'team_state_override', 'announcement_created',
                'pitch_started', 'pitch_completed', 'pitch_cancelled', 'pitch_skipped',
                'pitch_queue_reordered', 'bidding_opened', 'bidding_closed',
                'cluster_stage_changed', 'cluster_monitor_assigned', 'cluster_settings_updated',
                'cluster_created', 'teams_shuffled', 'team_cluster_reassigned',
                'teams_bulk_assigned', 'team_updated'
            ]);

            const { data: logsData, error: logsError } = await query;

            if (logsError) {
                console.error('Logs fetch error:', logsError);
                // If RLS prevents access, show empty state
                setLogs([]);
            } else {
                setLogs(logsData || []);
            }
        } catch (err) {
            console.error('Failed to fetch data:', err);
            setError('Failed to load logs');
        } finally {
            setLoading(false);
        }
    }, [router, supabase]);

    useEffect(() => {
        fetchData();

        // Real-time subscription for new logs
        const channel = supabase
            .channel('audit-logs-changes')
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'audit_logs'
            }, () => {
                fetchData();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [fetchData, supabase]);

    const handleRefresh = async () => {
        setIsRefreshing(true);
        await fetchData();
        setIsRefreshing(false);
    };

    const formatTimestamp = (timestamp: string) => {
        const date = new Date(timestamp);
        const now = new Date();
        const diffMs = now.getTime() - date.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);

        if (diffMins < 1) return 'Just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays < 7) return `${diffDays}d ago`;
        
        return date.toLocaleDateString('en-US', { 
            month: 'short', 
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    const formatEventType = (eventType: string) => {
        return eventType
            .replace(/_/g, ' ')
            .replace(/\b\w/g, l => l.toUpperCase());
    };

    const filteredLogs = filter === 'all' 
        ? logs 
        : logs.filter(log => {
            if (filter === 'pitch') return log.event_type.includes('pitch');
            if (filter === 'bidding') return log.event_type.includes('bidding');
            if (filter === 'event') return log.event_type.includes('event');
            if (filter === 'team') return log.event_type.includes('team');
            if (filter === 'cluster') return log.event_type.includes('cluster');
            return true;
        });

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
                    <div className="flex items-center gap-3">
                        <FileText className="w-6 h-6 text-primary" />
                        <div>
                            <h1 className="text-lg font-bold">Audit Logs</h1>
                            <p className="text-[10px] text-gray-500 font-mono">{logs.length} ENTRIES</p>
                        </div>
                    </div>
                    
                    <button
                        onClick={handleRefresh}
                        disabled={isRefreshing}
                        className="w-10 h-10 border border-[#262626] flex items-center justify-center hover:border-primary transition-colors"
                    >
                        <RefreshCw className={`w-4 h-4 text-gray-400 ${isRefreshing ? 'animate-spin' : ''}`} />
                    </button>
                </div>

                {/* Filters */}
                <div className="flex gap-2 overflow-x-auto pb-1">
                    {['all', 'pitch', 'bidding', 'event', 'team', 'cluster'].map((f) => (
                        <button
                            key={f}
                            onClick={() => setFilter(f)}
                            className={`px-3 py-1.5 text-xs font-mono whitespace-nowrap transition-colors ${
                                filter === f
                                    ? 'bg-primary text-black'
                                    : 'bg-[#1A1A1A] text-gray-400 hover:bg-[#262626]'
                            }`}
                        >
                            {f.toUpperCase()}
                        </button>
                    ))}
                </div>
            </header>

            <div className="px-4 py-4">
                {/* Logs Timeline */}
                <div className="space-y-2">
                    {filteredLogs.length === 0 ? (
                        <div className="text-center py-12">
                            <FileText className="w-12 h-12 text-gray-700 mx-auto mb-4" />
                            <p className="text-gray-500">No audit logs found</p>
                            {!isSuperAdmin && (
                                <p className="text-xs text-gray-600 mt-2">
                                    Full logs are only visible to super admins
                                </p>
                            )}
                        </div>
                    ) : (
                        filteredLogs.map((log) => {
                            const Icon = actionIcons[log.event_type] || FileText;
                            const colorClass = actionColors[log.event_type] || 'text-gray-500 bg-gray-500/10';
                            const isExpanded = expandedLog === log.id;

                            return (
                                <div
                                    key={log.id}
                                    className="border border-[#1A1A1A] bg-[#0A0A0A]"
                                >
                                    <button
                                        onClick={() => setExpandedLog(isExpanded ? null : log.id)}
                                        className="w-full p-3 flex items-start gap-3 text-left"
                                    >
                                        {/* Icon */}
                                        <div className={`w-8 h-8 rounded flex items-center justify-center flex-shrink-0 ${colorClass}`}>
                                            <Icon className="w-4 h-4" />
                                        </div>

                                        {/* Content */}
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2">
                                                <h4 className="font-semibold text-white text-sm">
                                                    {formatEventType(log.event_type)}
                                                </h4>
                                            </div>
                                            <div className="flex items-center gap-2 mt-1">
                                                <User className="w-3 h-3 text-gray-600" />
                                                <span className="text-xs text-gray-500">
                                                    {log.actor?.full_name || 'System'}
                                                </span>
                                                <span className="text-gray-700">•</span>
                                                <Clock className="w-3 h-3 text-gray-600" />
                                                <span className="text-xs text-gray-500">
                                                    {formatTimestamp(log.created_at)}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Expand indicator */}
                                        <ChevronDown className={`w-4 h-4 text-gray-600 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                                    </button>

                                    {/* Expanded details */}
                                    {isExpanded && (
                                        <div className="px-3 pb-3 pt-0 border-t border-[#1A1A1A] mt-0">
                                            <div className="bg-[#111] p-3 mt-3">
                                                <p className="text-[10px] text-gray-500 font-mono mb-2">METADATA</p>
                                                <pre className="text-xs text-gray-400 overflow-x-auto">
                                                    {JSON.stringify(log.metadata || {}, null, 2)}
                                                </pre>
                                            </div>
                                            {log.target_id && (
                                                <div className="mt-2 flex items-center gap-2">
                                                    <span className="text-[10px] text-gray-500 font-mono">TARGET:</span>
                                                    <span className="text-xs text-gray-400 font-mono">{log.target_id}</span>
                                                </div>
                                            )}
                                            {log.ip_address && (
                                                <div className="mt-1 flex items-center gap-2">
                                                    <span className="text-[10px] text-gray-500 font-mono">IP:</span>
                                                    <span className="text-xs text-gray-400 font-mono">{log.ip_address}</span>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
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
