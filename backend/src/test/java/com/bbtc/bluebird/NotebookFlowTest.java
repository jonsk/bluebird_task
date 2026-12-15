package com.bbtc.bluebird;

import com.bbtc.bluebird.common.exception.ErrorCode;
import com.bbtc.bluebird.config.security.JwtUtils;
import com.bbtc.bluebird.modules.identity.domain.SysUser;
import com.bbtc.bluebird.modules.identity.infrastructure.SysUserMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 自由笔记：两级结构（笔记本 → 笔记）、**仅自己可见**、标题回落、
 * 乐观锁、删本级联、跨本搜索。
 */
@SpringBootTest(properties = {"app.config.release=false"})
@AutoConfigureMockMvc
class NotebookFlowTest {

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        String db = System.getProperty("java.io.tmpdir") + "/bluebird-notebook-" + UUID.randomUUID() + ".db";
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + db);
        try {
            String dir = Files.createTempDirectory("bb-notebook-files").toString();
            registry.add("app.storage.root", () -> dir);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper objectMapper;

    @Autowired
    SysUserMapper userMapper;

    @Autowired
    JwtUtils jwtUtils;

    /* ==================== fixtures ==================== */

    private SysUser user(String prefix) {
        SysUser u = new SysUser();
        String name = prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
        u.setUsername(name);
        u.setName(prefix);
        u.setRoleCode("USER");
        u.setStatus("ACTIVE");
        u.setDeleted(0);
        userMapper.insert(u);
        return u;
    }

    private MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder b, SysUser u) {
        return b.header("Authorization",
                "Bearer " + jwtUtils.createAccess(u.getId(), u.getUsername(), u.getRoleCode()));
    }

    private JsonNode body(String raw) throws Exception {
        return objectMapper.readTree(raw);
    }

    private JsonNode createBook(SysUser u, String name) throws Exception {
        String raw = mvc.perform(auth(post("/api/v1/notebooks"), u)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        return body(raw).path("data");
    }

    private JsonNode createPage(SysUser u, long bookId, String title, String content) throws Exception {
        String payload = objectMapper.writeValueAsString(
                java.util.Map.of("title", title == null ? "" : title, "content", content));
        String raw = mvc.perform(auth(post("/api/v1/notebooks/" + bookId + "/pages"), u)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        return body(raw).path("data");
    }

    /* ==================== 用例 ==================== */

    @Test
    void 笔记本列表含每本笔记数且只含自己的() throws Exception {
        SysUser a = user("A");
        SysUser b = user("B");
        JsonNode book = createBook(a, "工作");
        long bookId = book.path("id").asLong();
        assertEquals(0, book.path("pageCount").asLong());

        createPage(a, bookId, "第一篇", "<p>内容一</p>");
        createPage(a, bookId, "第二篇", "<p>内容二</p>");

        String raw = mvc.perform(auth(get("/api/v1/notebooks"), a))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode books = body(raw).path("data");
        assertEquals(1, books.size());
        assertEquals(2, books.get(0).path("pageCount").asLong());

        // B 看不到 A 的笔记本
        String rawB = mvc.perform(auth(get("/api/v1/notebooks"), b))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertEquals(0, body(rawB).path("data").size());
    }

    @Test
    void 他人笔记本与笔记一律404() throws Exception {
        SysUser a = user("A");
        SysUser b = user("B");
        long bookId = createBook(a, "私密").path("id").asLong();
        long pageId = createPage(a, bookId, "标题", "<p>正文</p>").path("id").asLong();

        mvc.perform(auth(get("/api/v1/notebooks/" + bookId + "/pages"), b))
                .andExpect(status().isNotFound());
        mvc.perform(auth(get("/api/v1/note-pages/" + pageId), b))
                .andExpect(status().isNotFound());
        mvc.perform(auth(put("/api/v1/note-pages/" + pageId), b)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"<p>篡改</p>\",\"version\":0}"))
                .andExpect(status().isNotFound());
        mvc.perform(auth(delete("/api/v1/note-pages/" + pageId), b))
                .andExpect(status().isNotFound());
    }

    @Test
    void 标题为空时回落到正文首行() throws Exception {
        SysUser a = user("A");
        long bookId = createBook(a, "灵感").path("id").asLong();
        createPage(a, bookId, null, "<h1>会议纪要</h1><p>第一段内容</p>");

        String raw = mvc.perform(auth(get("/api/v1/notebooks/" + bookId + "/pages"), a))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode row = body(raw).path("data").path("list").get(0);
        assertEquals("会议纪要", row.path("title").asText());
        assertTrue(row.path("summary").asText().contains("会议纪要"));
    }

    @Test
    void 更新走乐观锁版本号递增() throws Exception {
        SysUser a = user("A");
        long bookId = createBook(a, "工作").path("id").asLong();
        JsonNode created = createPage(a, bookId, "标题", "<p>v1</p>");
        long pageId = created.path("id").asLong();
        long version = created.path("version").asLong();

        String raw = mvc.perform(auth(put("/api/v1/note-pages/" + pageId), a)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"<p>v2</p>\",\"version\":" + version + "}"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode updated = body(raw).path("data");
        assertTrue(updated.path("content").asText().contains("v2"));
        assertNotEquals(version, updated.path("version").asLong());

        // 用旧版本号再更新 → 乐观锁冲突（业务异常按项目约定回 HTTP 200 + code=10006）
        mvc.perform(auth(put("/api/v1/note-pages/" + pageId), a)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"<p>v3</p>\",\"version\":" + version + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(ErrorCode.VERSION_CONFLICT.getCode()));
    }

    @Test
    void 删除笔记本级联删除本内笔记() throws Exception {
        SysUser a = user("A");
        long bookId = createBook(a, "待删").path("id").asLong();
        long pageId = createPage(a, bookId, "标题", "<p>正文</p>").path("id").asLong();

        mvc.perform(auth(delete("/api/v1/notebooks/" + bookId), a))
                .andExpect(status().isOk());

        // 本没了
        String raw = mvc.perform(auth(get("/api/v1/notebooks"), a))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertEquals(0, body(raw).path("data").size());
        // 本内笔记也没了
        mvc.perform(auth(get("/api/v1/note-pages/" + pageId), a))
                .andExpect(status().isNotFound());
    }

    @Test
    void 跨本搜索只搜到自己的笔记() throws Exception {
        SysUser a = user("A");
        SysUser b = user("B");
        long bookA = createBook(a, "工作").path("id").asLong();
        createPage(a, bookA, "周会纪要", "<p>讨论了季度目标</p>");
        long bookB = createBook(b, "工作").path("id").asLong();
        createPage(b, bookB, "周会纪要", "<p>另一人的季度目标</p>");

        String raw = mvc.perform(auth(get("/api/v1/note-pages").param("keyword", "季度目标"), a))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode data = body(raw).path("data");
        assertEquals(1, data.path("total").asLong());
    }

    @Test
    void 卡片列表不含正文全文() throws Exception {
        SysUser a = user("A");
        long bookId = createBook(a, "工作").path("id").asLong();
        createPage(a, bookId, "标题", "<p>正文</p>");

        mvc.perform(auth(get("/api/v1/notebooks/" + bookId + "/pages"), a))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.list[0].content").doesNotExist());
    }
}
