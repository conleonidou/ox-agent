package com.personalagent.feature.conversation

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.personalagent.domain.agent.AgentMessage
import com.personalagent.domain.agent.AgentMessageKind
import com.personalagent.domain.agent.AgentRole

@Composable
fun ConversationScreen(
    messages: List<AgentMessage>,
    sample: Boolean,
    busy: Boolean,
    onSend: (String) -> Unit,
    onBack: () -> Unit,
    texting: Boolean = false,
) {
    var draft by rememberSaveable { mutableStateOf("") }
    val list = rememberLazyListState()
    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) list.animateScrollToItem(messages.lastIndex)
    }
    Column(Modifier.fillMaxSize().imePadding()) {
        Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
            TextButton(onClick = onBack) { Text("Back to my memory") }
            Text("Your agent", style = MaterialTheme.typography.headlineMedium)
            Text(
                if (sample) "Fictional sample conversation · kept separate from your memory."
                else if (texting)
                    "Also texted to your number; your carrier can read texts. Ask about any merchant."
                else "On this phone only. Ask about any merchant in your timeline.",
                style = MaterialTheme.typography.bodySmall,
            )
        }
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            state = list,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (messages.isEmpty())
                item {
                    Text(
                        "Nothing yet. I'll message you here when a routine changes, and you can ask me about any merchant.",
                        Modifier.padding(8.dp),
                    )
                }
            items(messages, key = { it.id }) { Bubble(it) }
        }
        Row(
            Modifier.fillMaxWidth().padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = draft,
                onValueChange = { if (it.length <= MAX_QUESTION) draft = it },
                modifier = Modifier.weight(1f),
                placeholder = { Text("Ask about a merchant") },
                enabled = !busy,
                maxLines = 4,
            )
            Button(
                onClick = {
                    onSend(draft.trim())
                    draft = ""
                },
                enabled = !busy && draft.isNotBlank(),
            ) {
                Text("Send")
            }
        }
    }
}

@Composable
private fun Bubble(message: AgentMessage) {
    val mine = message.role == AgentRole.USER
    Box(
        Modifier.fillMaxWidth(),
        contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Surface(
            color =
                if (mine) MaterialTheme.colorScheme.primaryContainer
                else MaterialTheme.colorScheme.surfaceVariant,
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth(0.85f),
        ) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                label(message)?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
                Text(message.text)
                if (message.modelPhrased)
                    Text(
                        "Phrased by your local model from your purchase facts",
                        style = MaterialTheme.typography.bodySmall,
                    )
            }
        }
    }
}

private fun label(message: AgentMessage): String? =
    when (message.kind) {
        AgentMessageKind.NUDGE -> "Routine change"
        AgentMessageKind.DIGEST -> "Weekly summary"
        else -> null
    }

private const val MAX_QUESTION = 500
