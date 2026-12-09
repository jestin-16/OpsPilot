package com.opspilot.repository;

import com.opspilot.entity.PullRequestLogEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

@Repository
public interface PullRequestLogRepository extends JpaRepository<PullRequestLogEntity, Long> {
    List<PullRequestLogEntity> findTop50ByOrderByUpdatedAtDesc();
    List<PullRequestLogEntity> findByProject_IdOrderByUpdatedAtDesc(Long projectId);
    List<PullRequestLogEntity> findTop50ByProject_IdInOrderByUpdatedAtDesc(Collection<Long> projectIds);
    Optional<PullRequestLogEntity> findByProject_IdAndPrNumber(Long projectId, Integer prNumber);
    void deleteByProject_Id(Long projectId);
}
