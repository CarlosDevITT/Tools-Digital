// Barrel: a camada de dados foi dividida por domínio em ./neon/.
// Importadores continuam usando este arquivo, com os mesmos nomes.
export {neon,auth,isPermanentSyncError,getSession,getFreshAuthToken,signIn,signUp,signOut,makeCloudId} from "./neon/client.js?v=5.76.0";
export {pendingCloudDeletions,rememberCloudDeletion,forgetCloudDeletion,syncPending,markSyncPending,refreshSyncPendingFlag,pendingOps,enqueueOps,flushOpsQueue} from "./neon/sync-queue.js?v=5.76.0";
export {pullCloud,pushCloud,deleteCloudRecord,deleteCloudFavorite,replaceCloudFavorites} from "./neon/sync.js?v=5.76.0";
export {saveFinanceTransaction,listFinanceEntities,saveFinanceEntity,deleteFinanceEntity,getFamilyFinanceContext,listFinanceMembers,saveFinanceMember,deleteFinanceMember,listFinanceAccounts,saveFinanceAccount,deleteFinanceAccount,createFinanceInvite,listFinanceInvites,reconcileFamilyMemberships,getFinanceInvite,acceptFinanceInvite} from "./neon/finance.js?v=5.76.0";
export {saveKnowledgeNote,syncNoteLinks,getNoteBacklinks,getKnowledgeGraph,searchKnowledgeNotes} from "./neon/notes.js?v=5.76.0";
export {cloudCounts,getProfile,saveProfile,listWorkspaces,saveWorkspace,deleteWorkspace,listSettings,saveSettings,requestPasswordReset,getInfrastructureStatus,getCurrentModuleAccess,adminListUsers,adminSetUserAccess} from "./neon/account.js?v=5.76.0";
export {listCloudProjects,saveCloudProject,deleteCloudProject,listFlows,saveFlowDocument,deleteFlowDocument,migrateProjects} from "./neon/projects-flows.js?v=5.76.0";
export {listActivity,addActivity,pushActivity} from "./neon/activity.js?v=5.76.0";
export {listToolCockpitSnapshot,getToolKnowledgeEntry,searchToolKnowledge,saveToolKnowledgeEntry,deleteToolKnowledgeEntry,saveToolChecklistTemplate,startToolChecklist,setToolChecklistItem,listToolChecklistRuns,getActiveToolChecklistRun,completeToolChecklistRun,deleteToolChecklistTemplate,saveToolQuickLink,listServiceOrders,saveServiceOrder,deleteServiceOrder,listToolStacks,saveToolStack,deleteToolStack,listToolCategories,saveCustomTool,deleteCustomTool} from "./neon/tools.js?v=5.76.0";
export {listVaultItems,saveVaultItem,deleteVaultItem,logVaultAccess,listVaultAudit} from "./neon/vault.js?v=5.76.0";
export {loadAiOperations,saveAiOperations} from "./neon/ai.js?v=5.76.0";
