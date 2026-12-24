package services.world.objects

/** 调用方明确扣 MP 的地点限制，避免在总图也能进行只能在场内发起的操作。 */
enum SpendingScope:
  case InSceneOnly  // 例如建圈、圈内发言
  case AtlasAllowed // 例如私聊、群聊
