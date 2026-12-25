
package com.opspilot.repository;

import com.opspilot.entity.Deployment;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.Project;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface LogRepository extends JpaRepository<LogEntity, Long>, org.springframework.data.jpa.repository.JpaSpecificationExecutor<LogEntity> {

    List<LogEntity> findAllByOrderByTimestampDesc();
    
    List<LogEntity> findByDeploymentOrderByTimestampAsc(Deployment deployment);
    
    java.util.Optional<LogEntity> findFirstBySourceServiceOrderByTimestampDesc(String sourceService);

    java.util.Optional<LogEntity> findFirstByProject_IdAndSourceServiceOrderByTimestampDesc(Long projectId, String sourceService);

    /** One project's logs (attached directly or through a deployment) in a time window, newest first. */
    @Query("SELECT l FROM LogEntity l LEFT JOIN l.deployment d WHERE " +
           "(l.project.id = :projectId OR d.project.id = :projectId) AND " +
           "l.timestamp BETWEEN :from AND :to AND " +
           "(:errorsOnly = false OR UPPER(l.logLevel) IN ('ERROR', 'WARN', 'WARNING')) " +
           "ORDER BY l.timestamp DESC")
    List<LogEntity> findProjectLogsBetween(
            @Param("projectId") Long projectId,
            @Param("from") java.time.LocalDateTime from,
            @Param("to") java.time.LocalDateTime to,
            @Param("errorsOnly") boolean errorsOnly,
            org.springframework.data.domain.Pageable page);

    @Query("SELECT l FROM LogEntity l LEFT JOIN l.deployment d LEFT JOIN d.project deploymentProject LEFT JOIN l.project directProject WHERE " +
           "(:projectId IS NULL OR deploymentProject.id = :projectId OR directProject.id = :projectId) AND " +
           "(:sourceService IS NULL OR l.sourceService = :sourceService) AND " +
           "(:logLevel IS NULL OR l.logLevel = :logLevel) AND " +
           "(:query IS NULL OR LOWER(l.message) LIKE :query) " +
           "ORDER BY l.timestamp DESC")
    List<LogEntity> searchLogs(
            @Param("projectId") Long projectId,
            @Param("sourceService") String sourceService,
            @Param("logLevel") String logLevel,
            @Param("query") String query,
            org.springframework.data.domain.Pageable page
    );

            @Query("SELECT l FROM LogEntity l LEFT JOIN l.deployment d LEFT JOIN d.project deploymentProject LEFT JOIN l.project directProject WHERE " +
                "(deploymentProject.owner.id = :ownerId OR directProject.owner.id = :ownerId) AND " +
                "(:projectId IS NULL OR deploymentProject.id = :projectId OR directProject.id = :projectId) AND " +
           "(:sourceService IS NULL OR l.sourceService = :sourceService) AND " +
           "(:logLevel IS NULL OR l.logLevel = :logLevel) AND " +
           "(:query IS NULL OR LOWER(l.message) LIKE :query) " +
           "ORDER BY l.timestamp DESC")
    List<LogEntity> searchLogsForOwner(
            @Param("ownerId") Long ownerId,
            @Param("projectId") Long projectId,
            @Param("sourceService") String sourceService,
            @Param("logLevel") String logLevel,
            @Param("query") String query,
            org.springframework.data.domain.Pageable page
    );
    
    /** Keyset-paginated severe webhook metadata candidates for exact JSON source matching across dialects. */
    @Query("SELECT l.logId, l.metadata FROM LogEntity l " +
           "WHERE l.project.id = :projectId " +
           "AND l.sourceType = :sourceType " +
           "AND UPPER(l.logLevel) IN ('ERROR', 'FATAL', 'CRITICAL') " +
           "AND l.timestamp >= :from AND l.timestamp <= :to " +
           "AND l.metadata IS NOT NULL " +
           "AND l.logId > :afterId " +
           "ORDER BY l.logId ASC")
    List<Object[]> findSevereMetadataBatchAfter(
            @Param("projectId") Long projectId,
            @Param("sourceType") String sourceType,
            @Param("from") java.time.LocalDateTime from,
            @Param("to") java.time.LocalDateTime to,
            @Param("afterId") Long afterId,
            org.springframework.data.domain.Pageable page);

    /** Bounded severe-log count for a specific source serialized into the TEXT metadata column. */
    @Query("SELECT COUNT(l) FROM LogEntity l " +
           "WHERE l.project.id = :projectId " +
           "AND l.sourceType = :sourceType " +
           "AND UPPER(l.logLevel) IN ('ERROR', 'FATAL', 'CRITICAL') " +
           "AND l.timestamp >= :from AND l.timestamp <= :to " +
           "AND l.metadata IS NOT NULL " +
           "AND (l.metadata LIKE :metadataCompact OR l.metadata LIKE :metadataSpaced)")
    long countSevereLogsForMetadataSource(
            @Param("projectId") Long projectId,
            @Param("sourceType") String sourceType,
            @Param("metadataCompact") String metadataCompact,
            @Param("metadataSpaced") String metadataSpaced,
            @Param("from") java.time.LocalDateTime from,
            @Param("to") java.time.LocalDateTime to);

    @org.springframework.data.jpa.repository.Modifying
    @Query("DELETE FROM LogEntity l WHERE l.deployment.id IN (SELECT d.id FROM Deployment d WHERE d.project.id = :projectId) OR l.project.id = :projectId")
    void deleteLogsByProjectId(@Param("projectId") Long projectId);
}
